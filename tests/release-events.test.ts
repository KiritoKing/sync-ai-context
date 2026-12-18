import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@rstest/core';
import { parse } from 'yaml';
import { cleanupTempDir, createTempDir, writeTextFile } from './fixtures';

test('release gates run against real refs and cannot retarget tags', async () => {
  const workflow = parse(
    await readFile('.github/workflows/release.yml', 'utf8'),
  );
  const script = workflow.jobs.verify.steps.find(
    (s: { id?: string }) => s.id === 'version',
  ).run;
  const root = await createTempDir();
  try {
    const git = (...args: string[]) =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', 'test');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'tag.gpgsign', 'false');
    await writeTextFile(root, 'package.json', '{"version":"1.2.3"}');
    git('add', 'package.json');
    git('commit', '-qm', 'initial');
    const main = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', main);
    git('tag', '-a', 'v1.2.3', '-m', 'release');
    git('commit', '--allow-empty', '-qm', 'outside main');
    const other = git('rev-parse', 'HEAD');
    git('tag', 'v1.2.4');
    const output = path.join(root, 'out');
    async function check(
      event: string,
      ref: string,
      sha: string,
      version = '',
    ) {
      git('checkout', '-q', '--detach', sha);
      await writeFile(output, '');
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          VERSION: version,
          GITHUB_OUTPUT: output,
          DEFAULT_BRANCH: 'main',
          GITHUB_EVENT_NAME: event,
          GITHUB_REF: ref,
          GITHUB_SHA: sha,
        },
      });
      if (result.status !== 0) return 'denied';
      return (await readFile(output, 'utf8')).trim();
    }
    const expected = 'release_version=1.2.3\nrelease_tag=v1.2.3';
    expect(await check('push', 'refs/tags/v1.2.3', main)).toBe(expected);
    expect(await check('push', 'refs/tags/v1.2.4', other)).toBe('denied');
    expect(await check('push', 'refs/tags/v1.2.4', main)).toBe('denied');
    expect(await check('push', 'refs/tags/v1.2.9', main)).toBe('denied');
    expect(await check('push', 'refs/heads/main', main)).toBe('denied');
    expect(
      await check('workflow_dispatch', 'refs/heads/main', main, '1.2.3'),
    ).toBe(expected);
    expect(
      await check('workflow_dispatch', 'refs/heads/main', main, '1.2.4'),
    ).toBe('denied');
    expect(
      await check('workflow_dispatch', 'refs/heads/main', main, '1.2.5'),
    ).toContain('release_tag=v1.2.5');
    expect(
      await check('workflow_dispatch', 'refs/heads/dev', main, '1.2.5'),
    ).toBe('denied');
    for (const bad of ['01.2.3', '1.2.3-rc', '1.2.3\nx=1', '1.2.3\n']) {
      expect(
        await check('workflow_dispatch', 'refs/heads/main', main, bad),
      ).toBe('denied');
    }
  } finally {
    await cleanupTempDir(root);
  }
});

test('registry check skips only a byte-identical published version', async () => {
  const workflow = parse(
    await readFile('.github/workflows/release.yml', 'utf8'),
  );
  const script = workflow.jobs.publish.steps.find(
    (s: { id?: string }) => s.id === 'registry',
  ).run;
  const root = await createTempDir();
  try {
    const file = 'release/sync-ai-context-1.2.3.tgz';
    const contents = 'verified package';
    const digest = createHash('sha512').update(contents).digest('base64');
    const output = path.join(root, 'out');
    await writeTextFile(root, file, contents);
    await writeTextFile(
      root,
      'fixture.mjs',
      `
      globalThis.fetch = async () => ({
        ok: process.env.MODE !== 'offline',
        json: () => ({versions: process.env.MODE === 'missing' ? {} :
          {'1.2.3': {dist: {integrity: process.env.MODE}}}}),
      });
    `,
    );
    async function check(mode: string) {
      await writeFile(output, '');
      const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          NODE_OPTIONS: '--import=./fixture.mjs',
          GITHUB_OUTPUT: output,
          RELEASE_VERSION: '1.2.3',
          RUNNER_TEMP: root,
          MODE: mode,
        },
      });
      if (result.status !== 0) return 'denied';
      return (await readFile(output, 'utf8')).trim();
    }
    expect(await check('missing')).toBe('publish=true');
    expect(await check('sha512-' + digest)).toBe('publish=false');
    expect(await check('different')).toBe('denied');
    expect(await check('offline')).toBe('denied');
  } finally {
    await cleanupTempDir(root);
  }
});
