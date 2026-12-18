import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtemp,
  mkdir,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await mkdtemp(path.join(os.tmpdir(), 'context-sync-package-'));

function run(command, args, cwd, expected = 0) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    expected,
    [command, ...args, result.stdout, result.stderr].join('\n'),
  );
  return result.stdout + result.stderr;
}

function runPnpm(args, cwd) {
  const cli = process.env.npm_execpath;
  return cli
    ? run(process.execPath, [cli, ...args], cwd)
    : run('pnpm', args, cwd);
}

try {
  let tarball;
  if (process.argv[2]) {
    tarball = path.resolve(process.argv[2]);
  } else {
    runPnpm(['pack', '--pack-destination', root], process.cwd());
    const packages = (await readdir(root)).filter((name) =>
      name.endsWith('.tgz'),
    );
    assert.equal(packages.length, 1, 'expected one packed tarball');
    tarball = path.join(root, packages[0]);
  }
  const consumer = path.join(root, 'consumer');
  await mkdir(consumer);
  await writeFile(
    path.join(consumer, 'package.json'),
    JSON.stringify({ private: true, type: 'module' }),
  );
  runPnpm(
    [
      'add',
      tarball,
      'typescript@5.9.3',
      '--ignore-scripts',
      '--store-dir',
      path.join(root, 'store'),
    ],
    consumer,
  );

  const installed = await realpath(
    path.join(consumer, 'node_modules/sync-ai-context'),
  );
  assert.ok(
    installed.startsWith((await realpath(consumer)) + path.sep),
    'package must resolve inside the consumer',
  );
  await writeFile(
    path.join(consumer, 'types.ts'),
    `
import { DEFAULT_TARGETS, parseConfig, syncContext, type ParsedConfig } from 'sync-ai-context';
import { runCli } from 'sync-ai-context/cli';
const config: ParsedConfig = parseConfig({
  source: {kind: 'canonical', skillsPath: 'source'},
  targets: {tool: DEFAULT_TARGETS.codex},
});
await syncContext({config});
const exitCode: number = await runCli(['doctor']);
if (false) {
  // @ts-expect-error: presets are not symbols
  const wrong: symbol = DEFAULT_TARGETS;
  // @ts-expect-error: config cannot be a number
  const bad: ParsedConfig = 123;
  // @ts-expect-error: sync requires an options object
  await syncContext('invalid');
}
`,
  );
  for (const skipLibCheck of [false, true]) {
    await writeFile(
      path.join(consumer, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          noEmit: true,
          skipLibCheck,
          types: [],
        },
        files: ['types.ts'],
      }),
    );
    runPnpm(['exec', 'tsc', '-p', '.'], consumer);
    console.log(`NodeNext with skipLibCheck=${skipLibCheck}: passed`);
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
