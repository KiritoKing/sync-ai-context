import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, expect, test } from '@rstest/core';
import { runCli } from '../src/cli';
import { cleanupTempDir, createTempDir, writeTextFile } from './fixtures';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await cleanupTempDir(dir);
});
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
async function fixture(profile = 'default') {
  const cwd = await createTempDir('rules-sync-');
  dirs.push(cwd);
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
      stderr,
      result: stdout[0]?.startsWith('{') ? JSON.parse(stdout[0]) : undefined,
    };
  };
  const snapshot =
    profile === 'default'
      ? 'generated/AGENTS.md'
      : `generated/${profile}/AGENTS.md`;
  for (const device of ['mac', 'boe']) {
    await writeTextFile(cwd, device + '/sections/common.md', 'Shared before\n');
    await writeTextFile(
      cwd,
      device + '/sections/device.md',
      device + ' only\n',
    );
    await writeTextFile(
      cwd,
      device + '/config.yaml',
      `version: 1\nprofiles: {${profile}: {sections: [common, device]}}\n`,
    );
    await writeTextFile(
      cwd,
      device + '/' + snapshot,
      'Unmanaged ' + device + '\r\n',
    );
    expect(
      (
        await run(
          'generate',
          '--source',
          device,
          ...(profile === 'default' ? [] : ['--profile', profile]),
          '-o',
          device + '/' + snapshot,
        )
      ).code,
    ).toBe(0);
  }
  await writeTextFile(
    cwd,
    'manifest.json',
    JSON.stringify({ version: 1, domains: { personal: ['common'] } }),
  );
  const baseline = JSON.stringify({ common: sha('Shared before\n') });
  const sync = (...args: string[]) =>
    run(
      'sync',
      '--source',
      'mac',
      '--target',
      'boe',
      '--manifest',
      'manifest.json',
      ...args,
    );
  return { cwd, run, sync, baseline };
}
test('initial agreement and changed source preview are read-only, staging uses receiver config', async () => {
  const f = await fixture();
  const first = await f.sync('--dry-run');
  expect(first.code).toBe(0);
  expect(first.result.status).toBe('unchanged');
  expect((await f.sync('--stage', 'empty-stage')).result.staged).toBe(false);
  await expect(fs.lstat(path.join(f.cwd, 'empty-stage'))).rejects.toThrow();

  const target = path.join(f.cwd, 'boe/generated/AGENTS.md');
  const before = await fs.readFile(target, 'utf8');
  const stat = await fs.stat(target);
  await writeTextFile(f.cwd, 'mac/sections/common.md', 'Shared after\n');
  const plan = await f.sync('--expected', f.baseline, '--dry-run');
  expect(plan.code).toBe(0);
  expect(plan.result.changed).toEqual(['common']);
  expect(plan.result.profiles.default.after.sha256).not.toBe(
    plan.result.profiles.default.before.sha256,
  );
  expect(await fs.readFile(target, 'utf8')).toBe(before);
  expect((await fs.stat(target)).mtimeMs).toBe(stat.mtimeMs);
  const stage = await f.sync('--expected', f.baseline, '--stage', 'candidate');
  expect(stage.code).toBe(0);
  const output = await fs.readFile(
    path.join(f.cwd, 'candidate/generated/AGENTS.md'),
    'utf8',
  );
  expect(output).toContain('Shared after');
  expect(output).toContain('boe only');
  expect(output).not.toContain('mac only');
  expect(output.startsWith('Unmanaged boe\r\n')).toBe(true);
  expect(
    await fs.readFile(path.join(f.cwd, 'candidate/config.yaml'), 'utf8'),
  ).toBe(await fs.readFile(path.join(f.cwd, 'boe/config.yaml'), 'utf8'));
  expect(await fs.readFile(target, 'utf8')).toBe(before);
}, 60000);
test('conflicts, unexpected snapshot drift, invalid allowlist and overlapping stage fail closed', async () => {
  const f = await fixture();
  await writeTextFile(f.cwd, 'mac/sections/common.md', 'New shared\n');
  expect((await f.sync('--dry-run')).code).toBe(1);
  await writeTextFile(f.cwd, 'boe/sections/common.md', 'BOE local edit\n');
  expect(
    (await f.sync('--expected', f.baseline, '--stage', 'candidate')).code,
  ).toBe(1);
  await expect(fs.lstat(path.join(f.cwd, 'candidate'))).rejects.toThrow();
  await writeTextFile(f.cwd, 'boe/sections/common.md', 'Shared before\n');
  const original = await fs.readFile(
    path.join(f.cwd, 'boe/generated/AGENTS.md'),
    'utf8',
  );
  await writeTextFile(
    f.cwd,
    'boe/generated/AGENTS.md',
    original.replace('Shared before', 'drift'),
  );
  expect((await f.sync('--expected', f.baseline, '--dry-run')).code).toBe(1);
  await writeTextFile(f.cwd, 'boe/generated/AGENTS.md', original);
  expect(
    (await f.sync('--expected', f.baseline, '--stage', 'boe/stage')).code,
  ).toBe(1);
  await writeTextFile(
    f.cwd,
    'manifest.json',
    JSON.stringify({ version: 1, domains: { personal: ['../device'] } }),
  );
  expect((await f.sync('--expected', f.baseline, '--dry-run')).code).toBe(1);
  await writeTextFile(
    f.cwd,
    'manifest.json',
    '{"version":1,"domains":{"personal":["common"],"personal":["device"]}}',
  );
  expect((await f.sync('--expected', f.baseline, '--dry-run')).code).toBe(1);
}, 30000);

test('plans and stages receiver snapshots with named profiles and no default', async () => {
  const f = await fixture('laptop');
  const config = await fs.readFile(path.join(f.cwd, 'boe/config.yaml'), 'utf8');
  const receiver = path.join(f.cwd, 'boe/generated/laptop/AGENTS.md');
  const before = await fs.readFile(receiver, 'utf8');
  await writeTextFile(f.cwd, 'mac/sections/common.md', 'Shared after\n');
  const plan = await f.sync('--expected', f.baseline, '--dry-run');
  expect(plan.stderr).toEqual([]);
  expect(plan.code).toBe(0);
  expect(Object.keys(plan.result.profiles)).toEqual(['laptop']);
  await expect(fs.lstat(path.join(f.cwd, 'candidate'))).rejects.toThrow();
  const stage = await f.sync('--expected', f.baseline, '--stage', 'candidate');
  expect(stage.code).toBe(0);
  expect(stage.result.staged).toBe(true);
  expect(stage.result.profiles).toEqual(plan.result.profiles);
  expect(
    await fs.readFile(path.join(f.cwd, 'candidate/config.yaml'), 'utf8'),
  ).toBe(config);
  const laptop = await fs.readFile(
    path.join(f.cwd, 'candidate/generated/laptop/AGENTS.md'),
    'utf8',
  );
  expect(laptop).toContain('Unmanaged boe\r\n');
  expect(laptop).toContain('Shared after');
  expect(laptop).toContain('boe only');
  expect(laptop).not.toContain('mac only');
  expect(await fs.readFile(receiver, 'utf8')).toBe(before);
  expect((await f.run('check', '--all', '--source', 'candidate')).code).toBe(0);
}, 60000);
