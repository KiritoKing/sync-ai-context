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
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.jobs.create_tag.needs).toEqual('verify');
    expect(workflow.jobs.publish.needs).toContain('verify');
    expect(workflow.jobs.publish.needs).toContain('create_tag');
    expect(workflow.jobs.verify.needs).toBeUndefined();
  });

  test.each([
    ['verify', true],
    ['[verify, create_tag]', true],
    ['\n      - verify\n      - create_tag', true],
    ['create_tag', false],
    ['[create_tag]', false],
    ['', false],
  ])('checks the publish job dependency structurally (%s)', async (needs, expected) => {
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
        '  create_tag:',
        '    needs: verify',
        '  unrelated:',
        '    needs: verify',
        '  publish:',
        needs ? `    needs: ${needs}` : '',
        '    permissions:',
        '      id-token: write',
        '    steps:',
        '      - run: pnpm publish --provenance --access public package.tgz',
        '      - run: gh release create v1.2.3',
      ].join('\n');
      await writeTextFile(root, '.github/workflows/release.yml', workflow);
      const result = spawnSync(
        process.execPath,
        [path.join(getRepoRoot(), 'scripts/check-open-source.mjs')],
        { cwd: root, encoding: 'utf8' },
      );
      expect(result.status).toBe(expected ? 0 : 1);
      if (!expected)
        expect(result.stderr).toContain(
          'publish job must depend on verify job',
        );
    } finally {
      await cleanupTempDir(root);
    }
  });
});
