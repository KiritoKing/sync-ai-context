import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { cleanupTempDir, createTempDir, writeTextFile } from './fixtures';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from '@rstest/core';

function getRepoRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), '..');
}

async function readPackageJson(): Promise<Record<string, unknown>> {
  const file = await readFile(path.join(getRepoRoot(), 'package.json'), 'utf8');
  return JSON.parse(file) as Record<string, unknown>;
}

function expectHttpsUrl(value: unknown, label: string): void {
  expect(typeof value).toBe('string');
  const url = new URL(value as string);
  expect(url.protocol).toBe('https:');
  expect(url.host.length > 0).toBe(true);
  expect(label.length > 0).toBe(true);
}

describe('open-source package metadata', () => {
  test('contains required npm metadata fields', async () => {
    const pkg = await readPackageJson();
    expect(typeof pkg.name).toBe('string');
    expect(typeof pkg.description).toBe('string');
    expect(typeof pkg.license).toBe('string');
    expect(typeof pkg.repository).toBe('object');
    expect(typeof pkg.homepage).toBe('string');
    expect(typeof pkg.bugs).toBe('object');
    expect(Array.isArray(pkg.keywords)).toBe(true);
    expect(typeof pkg.engines).toBe('object');
    expect(typeof pkg.publishConfig).toBe('object');
  });

  test('contains valid URLs for homepage and bugs', async () => {
    const pkg = await readPackageJson();
    expectHttpsUrl(pkg.homepage, 'homepage');
    const bugs = pkg.bugs as Record<string, unknown>;
    expectHttpsUrl(bugs.url, 'bugs.url');
  });

  test('has publish-ready cli entry metadata', async () => {
    const pkg = await readPackageJson();
    const files = pkg.files as string[];
    const bin = pkg.bin as Record<string, unknown>;
    const exportsMap = pkg.exports as Record<string, unknown>;

    expect(files.includes('dist')).toBe(true);
    expect(bin['context-sync']).toBe('./dist/bin.js');
    expect(typeof exportsMap['.']).toBe('object');
    expect(typeof exportsMap['./cli']).toBe('object');
    expect(pkg.private).toBe(undefined);
  });
});

describe('release automation workflow', () => {
  test('release is explicit and requires verification before tags and publish', async () => {
    const workflow = parse(
      await readFile(
        path.join(getRepoRoot(), '.github/workflows/release.yml'),
        'utf8',
      ),
    );
    expect(Object.keys(workflow.on).sort()).toEqual(['push', 'workflow_dispatch']);
    expect(workflow.on.push).toEqual({ tags: ['v*'] });
    expect(workflow.jobs.publish.steps.some((step: { run?: string }) =>
      step.run?.includes('npm publish --provenance --access public --ignore-scripts'),
    )).toBe(true);
    expect(workflow.jobs.create_tag.needs).toEqual('verify');
    expect(workflow.jobs.publish.needs).toContain('verify');
    expect(workflow.jobs.publish.needs).toContain('create_tag');
    expect(workflow.jobs.verify.needs).toBeUndefined();
    const verification = workflow.jobs.verify.steps
      .map((step: { run?: string }) => step.run ?? '')
      .join('\n');
    for (const command of [
      'pnpm run test',
      'pnpm run build',
      'pnpm run check:oss',
      'pnpm run check:badges',
      'pnpm run check:package',
    ]) {
      expect(verification).toContain(command);
    }
    expect(verification).not.toContain('git tag ');
    expect(verification).not.toContain('pnpm publish ');
    expect(
      workflow.jobs.verify.steps.some((step: { uses?: string }) =>
        step.uses?.startsWith('actions/upload-artifact@'),
      ),
    ).toBe(true);
    expect(
      workflow.jobs.publish.steps.some((step: { uses?: string }) =>
        step.uses?.startsWith('actions/download-artifact@'),
      ),
    ).toBe(true);
    // Simulate the default GitHub Actions success gate; no jobs are executed.
    const outcomes: Record<string, string> = {
      verify: 'failure',
      create_tag: 'skipped',
    };
    for (const job of [workflow.jobs.create_tag, workflow.jobs.publish]) {
      expect(job.if).toBeUndefined();
      const dependencies = Array.isArray(job.needs) ? job.needs : [job.needs];
      expect(
        dependencies.every(
          (dependency: string) => outcomes[dependency] === 'success',
        ),
      ).toBe(false);
    }
  });

  test.each([
    ['verify', 'verify', '', '', true, ''],
    ['[verify, create_tag]', '[verify]', '', '', true, ''],
    ['\n      - verify\n      - create_tag', 'verify', '', '', true, ''],
    [
      'create_tag',
      'verify',
      '',
      '',
      false,
      'publish job must depend on verify job',
    ],
    [
      '[create_tag]',
      'verify',
      '',
      '',
      false,
      'publish job must depend on verify job',
    ],
    ['', 'verify', '', '', false, 'publish job must depend on verify job'],
    [
      'verify',
      'unrelated',
      '',
      '',
      false,
      'create_tag job must depend on verify job',
    ],
    ['verify', 'verify', '    if: always()', '', false, 'success gate'],
    [
      'verify',
      'verify',
      '',
      '    continue-on-error: true',
      false,
      'continue-on-error',
    ],
  ])('checks release dependencies (%s, %s, %s, %s)', async (needs, tagNeeds, publishCondition, verifyOption, expected, message) => {
    const root = await createTempDir();
    try {
      const pkg = await readFile(
        path.join(getRepoRoot(), 'package.json'),
        'utf8',
      );
      await writeTextFile(root, 'package.json', pkg);
      const workflow = [
        'on: workflow_dispatch',
        'jobs:',
        '  verify:',
        '    runs-on: ubuntu-latest',
        verifyOption,
        '  create_tag:',
        `    needs: ${tagNeeds}`,
        '  unrelated:',
        '    needs: verify',
        '  publish:',
        needs ? `    needs: ${needs}` : '',
        publishCondition,
        '    permissions:',
        '      id-token: write',
        '    steps:',
        '      - run: npm publish --provenance --access public --ignore-scripts package.tgz',
        '      - run: gh release create v1.2.3',
      ].join('\n');
      await writeTextFile(root, '.github/workflows/release.yml', workflow);
      const result = spawnSync(
        process.execPath,
        [path.join(getRepoRoot(), 'scripts/check-open-source.mjs')],
        { cwd: root, encoding: 'utf8' },
      );
      expect(result.status).toBe(expected ? 0 : 1);
      if (!expected) expect(result.stderr).toContain(message);
    } finally {
      await cleanupTempDir(root);
    }
  });
});
