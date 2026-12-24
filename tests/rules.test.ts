import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, test } from '@rstest/core';
import { runCli } from '../src/cli';
import { cleanupTempDir, createTempDir, writeTextFile } from './fixtures';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
});
async function fixture() {
  const cwd = await createTempDir('rules-');
  dirs.push(cwd);
  await writeTextFile(
    cwd,
    'rules/config.yaml',
    'version: 1\ndefaults:\n  max_tokens: 200\nprofiles:\n  default:\n    sections: [beta, alpha]\n  narrow:\n    sections: [alpha]\n  all: {}\n',
  );
  await writeTextFile(cwd, 'rules/sections/alpha.md', 'Hello 世界\r\n');
  await writeTextFile(cwd, 'rules/sections/beta.md', 'Second.  \n');
  const output = path.join(cwd, 'AGENTS.md');
  const run = async (...args: string[]) => {
    const stdout: string[] = [],
      stderr: string[] = [];
    const code = await runCli(['rules', ...args], {
      cwd,
      stdout: (s) => stdout.push(s),
      stderr: (s) => stderr.push(s),
    });
    return {
      code,
      stdout,
      stderr,
      result: stdout[0]?.startsWith('{') ? JSON.parse(stdout[0]) : undefined,
    };
  };
  return { cwd, output, run };
}
const block = (id: string, body: string) =>
  '<managed-section-start:' +
  id +
  '>\n' +
  body +
  '\n</managed-section-end:' +
  id +
  '>';

test('generates ordered profiles, counts complete snapshot and checks without writing', async () => {
  const f = await fixture();
  const first = await f.run(
    'generate',
    '--source',
    '.',
    '--profile',
    'default',
    '-o',
    'AGENTS.md',
    '--json',
  );
  expect(first.code).toBe(0);
  expect(first.result).toMatchObject({
    status: 'ok',
    tokens: 33,
    tokenizer: 'o200k_base',
    updated: true,
    sections: ['beta', 'alpha'],
  });
  expect(await fs.readFile(f.output, 'utf8')).toBe(
    block('beta', 'Second.') + '\n\n' + block('alpha', 'Hello 世界') + '\n',
  );
  const before = await fs.stat(f.output);
  expect((await f.run('check', '--json')).result.updated).toBe(false);
  expect((await fs.stat(f.output)).mtimeMs).toBe(before.mtimeMs);
});
test('check --fix preserves independent bytes and managed slots', async () => {
  const f = await fixture();
  const custom =
    '\uFEFFprefix\r\n' +
    block('old', 'stale') +
    '\r\ncustom\r\n' +
    block('other', 'stale') +
    '\nlast';
  await fs.writeFile(f.output, custom);
  expect((await f.run('check')).code).toBe(1);
  expect(await fs.readFile(f.output, 'utf8')).toBe(custom);
  expect((await f.run('check', '--fix', '--json')).result.updated).toBe(true);
  expect(await fs.readFile(f.output, 'utf8')).toBe(
    custom
      .replace(block('old', 'stale'), block('beta', 'Second.'))
      .replace(block('other', 'stale'), block('alpha', 'Hello 世界')),
  );
});
test('budget, malformed markers and outside-profile sections fail without changing output', async () => {
  const f = await fixture();
  await fs.writeFile(f.output, 'custom');
  expect((await f.run('generate', '--max-tokens', '1')).code).toBe(1);
  expect(
    (await f.run('generate', '--profile', 'narrow', '--sections', 'beta')).code,
  ).toBe(1);
  expect(await fs.readFile(f.output, 'utf8')).toBe('custom');
  await fs.writeFile(f.output, '<managed-section-start:bad');
  expect((await f.run('check', '--fix')).code).toBe(1);
  expect(await fs.readFile(f.output, 'utf8')).toBe(
    '<managed-section-start:bad',
  );
});
test('rejects source paths, hardlinked config, dangling output and section symlinks', async () => {
  const f = await fixture();
  const config = path.join(f.cwd, 'rules/config.yaml');
  const original = await fs.readFile(config);
  await fs.link(config, f.output);
  expect((await f.run('generate')).code).toBe(1);
  expect((await f.run('generate', '-o', 'rules/sections/new.md')).code).toBe(1);
  expect(await fs.readFile(config)).toEqual(original);
  await fs.unlink(f.output);
  await fs.symlink('missing', f.output);
  expect((await f.run('generate')).code).toBe(1);
  await fs.unlink(f.output);
  await fs.symlink('alpha.md', path.join(f.cwd, 'rules/sections/extra.md'));
  expect((await f.run('generate', '--profile', 'all')).code).toBe(1);
});

test('dry-run previews missing output without creating files or directories', async () => {
  const f = await fixture();
  const result = await f.run(
    'generate',
    '--dry-run',
    '--json',
    '-o',
    'missing/AGENTS.md',
  );
  expect(result.code).toBe(0);
  expect(result.result).toMatchObject({
    drift: true,
    updated: false,
    wouldUpdate: true,
  });
  await expect(fs.lstat(path.join(f.cwd, 'missing'))).rejects.toThrow();
});

test('head insertion retains BOM and output symlink, then check is idempotent', async () => {
  const f = await fixture();
  const dest = path.join(f.cwd, 'local.md');
  await fs.writeFile(dest, '\uFEFFmanual\r\n');
  await fs.symlink('local.md', f.output);
  expect((await f.run('generate', '--placement', 'head')).code).toBe(0);
  expect(await fs.readlink(f.output)).toBe('local.md');
  const text = await fs.readFile(dest, 'utf8');
  expect(text.startsWith('\uFEFF' + block('beta', 'Second.'))).toBe(true);
  expect(text.endsWith('manual\r\n')).toBe(true);
  expect((await f.run('check', '--placement', 'head')).code).toBe(0);
});

test('invalid UTF-8, duplicate YAML and specials are rejected without writes', async () => {
  const f = await fixture();
  const raw = Buffer.from([0xff, 0xfe]);
  await fs.writeFile(f.output, raw);
  expect((await f.run('check', '--fix')).code).toBe(1);
  expect(await fs.readFile(f.output)).toEqual(raw);
  await fs.writeFile(f.output, '<|endoftext|>');
  expect((await f.run('generate')).code).toBe(1);
  expect(await fs.readFile(f.output, 'utf8')).toBe('<|endoftext|>');
  await fs.writeFile(
    path.join(f.cwd, 'rules/config.yaml'),
    'version: 1\nversion: 1\nprofiles: {default: {}}\n',
  );
  expect((await f.run('generate')).code).toBe(1);
});

test('wildcard filtering keeps profile order and removes excess slots only', async () => {
  const f = await fixture();
  expect((await f.run('generate', '--profile', 'all')).code).toBe(0);
  const first = await fs.readFile(f.output, 'utf8');
  expect(first.indexOf(block('alpha', 'Hello 世界'))).toBe(0);
  expect(
    (await f.run('generate', '--profile', 'narrow', '--sections', '*')).code,
  ).toBe(0);
  expect(await fs.readFile(f.output, 'utf8')).toBe(
    block('alpha', 'Hello 世界') + '\n\n\n',
  );
});

test('checks all named profiles without requiring a default profile', async () => {
  const f = await fixture();
  await writeTextFile(
    f.cwd,
    'rules/config.yaml',
    'version: 1\nprofiles: {laptop: {sections: [alpha]}, desktop: {sections: [beta]}}\n',
  );
  for (const profile of ['laptop', 'desktop']) {
    const output = `rules/generated/${profile}/AGENTS.md`;
    expect(
      (await f.run('generate', '--profile', profile, '-o', output)).code,
    ).toBe(0);
    expect(
      (await f.run('check', '--profile', profile, '-o', output)).code,
    ).toBe(0);
  }
  expect((await f.run('check')).stderr.join('\n')).toContain(
    'Unknown or invalid profile: default',
  );
  const checked = await f.run('check', '--all', '--json');
  expect(checked.stderr).toEqual([]);
  expect(checked.code).toBe(0);
  expect(Object.keys(checked.result.profiles)).toEqual(['laptop', 'desktop']);
  expect(checked.result.profiles.laptop.drift).toBe(false);
  expect(checked.result.profiles.desktop.drift).toBe(false);

  const output = path.join(f.cwd, 'rules/generated/desktop/AGENTS.md');
  await fs.writeFile(output, 'local text');
  const drift = await f.run('check', '--all', '--json');
  expect(drift.code).toBe(1);
  expect(drift.result.profiles.laptop.drift).toBe(false);
  expect(drift.result.profiles.desktop.drift).toBe(true);
  expect(await fs.readFile(output, 'utf8')).toBe('local text');
}, 30000);

test('check --all rejects an empty profile mapping', async () => {
  const f = await fixture();
  await writeTextFile(f.cwd, 'rules/config.yaml', 'version: 1\nprofiles: {}\n');
  expect((await f.run('check', '--all')).code).toBe(1);
});
