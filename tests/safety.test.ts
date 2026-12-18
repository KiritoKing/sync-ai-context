import { chmod, lstat, mkdir, realpath, symlink } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, test } from '@rstest/core';
import { checkContext, parseConfig, syncContext } from '../src/index';
import type { SyncMode } from '../src/types';
import {
  cleanupTempDir,
  createTempDir,
  readTextFile,
  writeSkillsTree,
  writeTextFile,
} from './fixtures';

const roots: string[] = [];
const canTestPermissions =
  process.platform !== 'win32' && process.getuid?.() !== 0;
afterEach(async () => {
  for (const root of roots.splice(0)) await cleanupTempDir(root);
});

async function fixture() {
  const root = await createTempDir();
  roots.push(root);
  await writeSkillsTree(root, 'canon/skills');
  await writeTextFile(root, 'outside/SKILL.md', 'external sentinel');
  return root;
}

function configFor(
  root: string,
  target: string,
  mode: SyncMode,
  source = 'canon/skills',
) {
  return parseConfig(
    {
      source: { kind: 'canonical', skillsPath: source },
      targets: { tool: { skillsPath: target, mode } },
    },
    root,
  );
}

test('copy detects an unmanaged directory symlink and leaves it and its referent intact', async () => {
  const root = await fixture();
  const config = configFor(root, 'target/skills', 'copy');
  expect((await syncContext({ config })).success).toBe(true);
  const extra = path.join(root, 'target/skills/local');
  await symlink('../../outside', extra, 'dir');
  const check = await checkContext({ config });
  const sync = await syncContext({ config });
  expect(check.success).toBe(false);
  expect(check.errors.join(' ')).toContain('local');
  expect(sync.success).toBe(false);
  expect((await lstat(extra)).isSymbolicLink()).toBe(true);
  expect(await readTextFile(root, 'outside/SKILL.md')).toBe(
    'external sentinel',
  );
});

test('copy detects a dangling extra symlink, including a .DS_Store symlink', async () => {
  const root = await fixture();
  const config = configFor(root, 'target/skills', 'copy');
  await syncContext({ config });
  const extra = path.join(root, 'target/skills/.DS_Store');
  await symlink('missing', extra);
  expect((await checkContext({ config })).success).toBe(false);
  expect((await syncContext({ config })).success).toBe(false);
  expect((await lstat(extra)).isSymbolicLink()).toBe(true);
});

test('copy check rejects a symlink at the directory root even with identical content', async () => {
  const root = await fixture();
  await symlink('canon/skills', path.join(root, 'copy'), 'dir');
  expect(
    (await checkContext({ config: configFor(root, 'copy', 'copy') })).success,
  ).toBe(false);
});

test('copy preserves existing source symlinks and recognizes equivalent copied links', async () => {
  const root = await fixture();
  await symlink('../../outside', path.join(root, 'canon/skills/shared'), 'dir');
  const config = configFor(root, 'target/skills', 'copy');
  expect((await syncContext({ config })).success).toBe(true);
  expect(await readTextFile(root, 'target/skills/shared/SKILL.md')).toBe(
    'external sentinel',
  );
  expect((await checkContext({ config })).success).toBe(true);
  await symlink('missing', path.join(root, 'target/skills/unmanaged'));
  expect((await syncContext({ config })).success).toBe(false);
});

for (const mode of ['copy', 'link'] as const) {
  for (const destination of [
    'canon/skills',
    'canon/skills/nested',
    'canon',
    'alias/skills/nested',
    'alias',
  ]) {
    test(`${mode} refuses overlap ${destination} before any selected write, including force`, async () => {
      const root = await fixture();
      // A parent alias resolves inside the source tree.
      await symlink('canon', path.join(root, 'alias'), 'dir');
      const config = parseConfig(
        {
          source: { kind: 'canonical', skillsPath: 'canon/skills' },
          targets: {
            first: { skillsPath: 'first', mode },
            second: { skillsPath: destination, mode },
          },
        },
        root,
      );
      const result = await syncContext({ config, force: true });
      expect(result.success).toBe(false);
      expect(result.errors.join(' ')).toContain('overlap');
      await expect(lstat(path.join(root, 'first'))).rejects.toBeDefined();
      expect(await readTextFile(root, 'canon/skills/skill-a/SKILL.md')).toBe(
        '# Skill A\n',
      );
    });
  }
}

test('refuses a target overlapping a different source artifact', async () => {
  const root = await fixture();
  await writeTextFile(root, 'memory/AGENTS.md', 'source memory');
  const config = parseConfig(
    {
      source: {
        kind: 'canonical',
        skillsPath: 'canon/skills',
        memoryPath: 'memory/AGENTS.md',
      },
      targets: {
        t: { skillsPath: 'memory', memoryPath: 'target.md', mode: 'copy' },
      },
    },
    root,
  );
  expect((await syncContext({ config, force: true })).success).toBe(false);
  expect(await readTextFile(root, 'memory/AGENTS.md')).toBe('source memory');
});

test('refuses overlapping selected targets before writing', async () => {
  const root = await fixture();
  const config = parseConfig(
    {
      source: { kind: 'canonical', skillsPath: 'canon/skills' },
      targets: {
        a: { skillsPath: 'target', mode: 'copy' },
        b: { skillsPath: 'target/nested', mode: 'copy' },
      },
    },
    root,
  );
  expect((await syncContext({ config, force: true })).success).toBe(false);
  await expect(lstat(path.join(root, 'target'))).rejects.toBeDefined();
});

test('link creation uses the real parent of an alias and is idempotent', async () => {
  const root = await fixture();
  await mkdir(path.join(root, 'some/sub/deep'), { recursive: true });
  await symlink('some/sub/deep', path.join(root, 'alias'), 'dir');
  const config = configFor(root, 'alias/skills', 'link');
  expect((await syncContext({ config })).success).toBe(true);
  expect(await readTextFile(root, 'alias/skills/skill-a/SKILL.md')).toBe(
    '# Skill A\n',
  );
  expect(await realpath(path.join(root, 'alias/skills'))).toBe(
    await realpath(path.join(root, 'canon/skills')),
  );
  expect((await checkContext({ config })).success).toBe(true);
  expect((await syncContext({ config })).success).toBe(true);
});

test('link check rejects a dangling lexical match through an aliased parent and force repairs it', async () => {
  const root = await fixture();
  await mkdir(path.join(root, 'some/sub/deep'), { recursive: true });
  await symlink('some/sub/deep', path.join(root, 'alias'), 'dir');
  await symlink('../canon/skills', path.join(root, 'alias/skills'), 'dir');
  const config = configFor(root, 'alias/skills', 'link');
  expect((await checkContext({ config })).success).toBe(false);
  expect((await syncContext({ config })).success).toBe(false);
  expect((await syncContext({ config, force: true })).success).toBe(true);
  expect(await readTextFile(root, 'alias/skills/skill-a/SKILL.md')).toBe(
    '# Skill A\n',
  );
});

test('link check accepts a correct real destination through an aliased parent', async () => {
  const root = await fixture();
  await mkdir(path.join(root, 'some/sub/deep'), { recursive: true });
  await symlink('some/sub/deep', path.join(root, 'alias'), 'dir');
  await symlink(
    '../../../canon/skills',
    path.join(root, 'alias/skills'),
    'dir',
  );
  expect(
    (await checkContext({ config: configFor(root, 'alias/skills', 'link') }))
      .success,
  ).toBe(true);
});

test.skipIf(!canTestPermissions)(
  'link check rejects an unreadable source instead of trusting the link text',
  async () => {
    const root = await fixture();
    await symlink('canon/skills', path.join(root, 'linked'), 'dir');
    const source = path.join(root, 'canon/skills');
    await chmod(source, 0);
    try {
      expect(
        (await checkContext({ config: configFor(root, 'linked', 'link') }))
          .success,
      ).toBe(false);
    } finally {
      await chmod(source, 0o700);
    }
  },
);

test.skipIf(!canTestPermissions)(
  'failed forced copy preserves the previous target',
  async () => {
    const root = await fixture();
    await writeTextFile(root, 'target/skills/local.md', 'old target');
    const sourceFile = path.join(root, 'canon/skills/skill-a/SKILL.md');
    await chmod(sourceFile, 0);
    try {
      const result = await syncContext({
        config: configFor(root, 'target/skills', 'copy'),
        force: true,
      });
      expect(result.success).toBe(false);
      expect(await readTextFile(root, 'target/skills/local.md')).toBe(
        'old target',
      );
    } finally {
      await chmod(sourceFile, 0o600);
    }
  },
);

test('copy refuses a local empty directory that would be deleted', async () => {
  const root = await fixture();
  const config = configFor(root, 'target/skills', 'copy');
  await syncContext({ config });
  await mkdir(path.join(root, 'target/skills/local'));
  expect((await checkContext({ config })).success).toBe(false);
  expect((await syncContext({ config })).success).toBe(false);
});

test('refuses removal of an intermediate symlink used by the source path', async () => {
  const root = await fixture();
  await mkdir(path.join(root, 'target'));
  await symlink(
    '../canon/skills',
    path.join(root, 'target/source-alias'),
    'dir',
  );
  await symlink('target/source-alias', path.join(root, 'source'), 'dir');
  const config = configFor(root, 'target', 'copy', 'source');
  expect((await syncContext({ config, force: true })).success).toBe(false);
  expect(await readTextFile(root, 'source/skill-a/SKILL.md')).toBe(
    '# Skill A\n',
  );
});

test('resolves absolute target paths containing a parent step after a symlink', async () => {
  const root = await fixture();
  await mkdir(path.join(root, 'canon/skills/parent'));
  await symlink('canon/skills/parent', path.join(root, 'alias'), 'dir');
  const config = configFor(root, root + '/alias/../nested', 'link');
  expect((await syncContext({ config, force: true })).success).toBe(false);
  await expect(
    lstat(path.join(root, 'canon/skills/nested')),
  ).rejects.toBeDefined();
});

test('copy refuses an existing root symlink even with a trailing separator', async () => {
  const root = await fixture();
  await writeSkillsTree(root, 'other');
  await symlink('other', path.join(root, 'copy'), 'dir');
  const config = configFor(root, path.join(root, 'copy') + path.sep, 'copy');
  const check = await checkContext({ config });
  const sync = await syncContext({ config });
  expect(check.success).toBe(false);
  expect(sync.success).toBe(false);
  expect((await lstat(path.join(root, 'copy'))).isSymbolicLink()).toBe(true);
  expect(await readTextFile(root, 'other/skill-a/SKILL.md')).toBe(
    '# Skill A\n',
  );
});

test('link target directory with trailing separator remains idempotent', async () => {
  const root = await fixture();
  const config = configFor(root, path.join(root, 'linked') + path.sep, 'link');
  expect((await syncContext({ config })).success).toBe(true);
  expect((await checkContext({ config })).success).toBe(true);
  expect((await syncContext({ config })).success).toBe(true);
});
