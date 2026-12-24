import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  lstat,
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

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

function runPnpm(args, cwd, expected = 0) {
  const cli = process.env.npm_execpath;
  return cli
    ? run(process.execPath, [cli, ...args], cwd, expected)
    : run('pnpm', args, cwd, expected);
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
  for (const [module, moduleResolution] of [
    ['NodeNext', 'NodeNext'],
    ['Node16', 'Node16'],
    ['ESNext', 'Bundler'],
  ]) {
    for (const skipLibCheck of [false, true]) {
      await writeFile(
        path.join(consumer, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            module,
            moduleResolution,
            target: 'ES2022',
            strict: true,
            noEmit: true,
            skipLibCheck,
            types: [],
          },
          files: ['types.ts'],
        }),
      );
      runPnpm(['exec', 'tsc', '-p', '.'], consumer);
      console.log(
        `${moduleResolution} with skipLibCheck=${skipLibCheck}: passed`,
      );
    }
  }

  const manifest = JSON.parse(
    await readFile(path.join(installed, 'package.json'), 'utf8'),
  );
  if (process.env.RELEASE_VERSION)
    assert.equal(manifest.version, process.env.RELEASE_VERSION);
  console.log(
    `Installed package ${manifest.name}@${manifest.version} on ${process.version}`,
  );

  const fresh = path.join(consumer, 'fresh-init');
  await mkdir(fresh);
  await writeFile(
    path.join(consumer, 'init.mjs'),
    `
import { runCli } from 'sync-ai-context/cli';
const promptAdapter = {
  select: async (_message, _choices, fallback) => fallback,
  multiSelect: async () => ['copilot'],
  input: async (_message, fallback) => fallback,
  confirm: async () => false,
};
process.exitCode = await runCli(['init'], {cwd: process.argv[2], promptAdapter});
`,
  );
  run(process.execPath, ['init.mjs', fresh], consumer);
  const generated = JSON.parse(
    await readFile(path.join(fresh, 'context-sync.config.json'), 'utf8'),
  );
  const schema = JSON.parse(
    await readFile(path.join(installed, 'context-sync.schema.json'), 'utf8'),
  );
  assert.equal(
    generated.$schema,
    'https://raw.githubusercontent.com/KiritoKing/sync-ai-context/main/context-sync.schema.json',
  );
  assert.equal(schema.$id, generated.$schema);
  assert.equal(generated.targets.copilot.skillsPath, '.github/skills');
  assert.equal(
    generated.targets.copilot.memoryPath,
    '.github/copilot-instructions.md',
  );
  const validate = new Ajv2020({ validateFormats: false }).compile(schema);
  assert.ok(validate(generated), JSON.stringify(validate.errors));
  console.log('Installed init (scripted prompts) and packaged schema: passed');

  const skill = '# Synthetic skill\n';
  await mkdir(path.join(consumer, 'canon/skills/example'), { recursive: true });
  await writeFile(path.join(consumer, 'canon/skills/example/SKILL.md'), skill);
  await writeFile(path.join(consumer, 'canon/AGENTS.md'), 'synthetic memory');
  await mkdir(path.join(consumer, 'some/sub/deep'), { recursive: true });
  await symlink('some/sub/deep', path.join(consumer, 'alias'), 'dir');
  await mkdir(path.join(consumer, 'outside'));
  await writeFile(path.join(consumer, 'outside/sentinel.txt'), 'untouched');

  const config = {
    source: {
      kind: 'canonical',
      skillsPath: 'canon/skills',
      memoryPath: 'canon/AGENTS.md',
    },
    targets: {
      copy: {
        skillsPath: 'copy/skills',
        memoryPath: 'copy/AGENTS.md',
        mode: 'copy',
      },
      link: {
        skillsPath: 'alias/skills',
        memoryPath: 'alias/AGENTS.md',
        mode: 'link',
      },
    },
  };
  const configFile = path.join(consumer, 'context-sync.config.json');
  await writeFile(configFile, JSON.stringify(config));
  // Also check the package-manager's command shim. Use this script's runtime
  // for the rest of the CLI checks, including minimum-supported Node.
  runPnpm(['exec', 'context-sync', 'doctor'], consumer);
  const binary = path.join(installed, manifest.bin['context-sync']);
  const cli = (args, expected = 0) =>
    run(process.execPath, [binary, ...args], consumer, expected);
  cli(['doctor']);
  cli(['check'], 1);
  cli(['sync', '--dry-run']);
  await assert.rejects(lstat(path.join(consumer, 'copy')), { code: 'ENOENT' });
  cli(['sync']);
  cli(['check']);
  assert.equal(
    await readFile(path.join(consumer, 'copy/skills/example/SKILL.md'), 'utf8'),
    skill,
  );
  assert.equal(
    await readFile(
      path.join(consumer, 'alias/skills/example/SKILL.md'),
      'utf8',
    ),
    skill,
  );
  assert.equal(
    await realpath(path.join(consumer, 'alias/skills')),
    await realpath(path.join(consumer, 'canon/skills')),
  );
  assert.equal(
    await readFile(path.join(consumer, 'alias/AGENTS.md'), 'utf8'),
    'synthetic memory',
  );

  const extra = path.join(consumer, 'copy/skills/unmanaged');
  await symlink('../../outside', extra, 'dir');
  assert.match(cli(['check'], 1), /copy drift/);
  assert.match(cli(['sync'], 1), /copy conflict/);
  assert.ok((await lstat(extra)).isSymbolicLink());
  assert.equal(
    await readFile(path.join(consumer, 'outside/sentinel.txt'), 'utf8'),
    'untouched',
  );
  cli(['sync', '--force']);
  cli(['check']);
  assert.equal(
    await readFile(path.join(consumer, 'outside/sentinel.txt'), 'utf8'),
    'untouched',
  );
  await assert.rejects(lstat(extra), { code: 'ENOENT' });
  // Even --force must refuse a target inside the source before making writes.
  config.targets.copy.skillsPath = 'canon/skills/nested';
  await writeFile(configFile, JSON.stringify(config));
  assert.match(cli(['sync', '--force'], 1), /overlap/);
  await assert.rejects(lstat(path.join(consumer, 'canon/skills/nested')), {
    code: 'ENOENT',
  });
  // The new package-name alias and the legacy binary must exercise the same rules implementation.
  await mkdir(path.join(consumer, 'rules/sections'), { recursive: true });
  await writeFile(
    path.join(consumer, 'rules/config.yaml'),
    'version: 1\nprofiles: {default: {sections: [common]}}\n',
  );
  await writeFile(
    path.join(consumer, 'rules/sections/common.md'),
    'Sample body.\n',
  );
  runPnpm(
    [
      'exec',
      'sync-ai-context',
      'rules',
      'generate',
      '--source',
      '.',
      '-o',
      'generated/AGENTS.md',
    ],
    consumer,
  );
  const rulesOutput = path.join(consumer, 'generated/AGENTS.md');
  const snapshot = await readFile(rulesOutput, 'utf8');
  const checked = JSON.parse(
    cli(['rules', 'check', '-o', 'generated/AGENTS.md', '--json']),
  );
  assert.equal(checked.status, 'ok');
  assert.equal(checked.tokenizer, 'o200k_base');
  await writeFile(
    rulesOutput,
    'local\r\n' + snapshot.replace('Sample body.', 'stale'),
  );
  cli(['rules', 'check', '-o', 'generated/AGENTS.md'], 1);
  cli(['rules', 'check', '-o', 'generated/AGENTS.md', '--fix']);
  assert.equal(await readFile(rulesOutput, 'utf8'), 'local\r\n' + snapshot);
  const sharedSource = path.join(consumer, 'publisher');
  await mkdir(path.join(sharedSource, 'sections'), { recursive: true });
  await writeFile(
    path.join(sharedSource, 'sections/common.md'),
    'Changed shared.\n',
  );
  const ruleTarget = path.join(consumer, 'receiver');
  await mkdir(path.join(ruleTarget, 'sections'), { recursive: true });
  await mkdir(path.join(ruleTarget, 'generated'));
  await writeFile(
    path.join(ruleTarget, 'sections/common.md'),
    'Sample body.\n',
  );
  await writeFile(
    path.join(ruleTarget, 'config.yaml'),
    'version: 1\nprofiles: {laptop: {sections: [common]}}\n',
  );
  cli([
    'rules',
    'generate',
    '--source',
    'receiver',
    '--profile',
    'laptop',
    '-o',
    'receiver/generated/laptop/AGENTS.md',
  ]);
  await writeFile(
    path.join(consumer, 'rules-policy.json'),
    JSON.stringify({ version: 1, domains: { personal: ['common'] } }),
  );
  const expected = JSON.stringify({
    common: createHash('sha256').update('Sample body.\n').digest('hex'),
  });
  const args = [
    'rules',
    'sync',
    '--source',
    'publisher',
    '--target',
    'receiver',
    '--manifest',
    'rules-policy.json',
    '--expected',
    expected,
  ];
  assert.equal(JSON.parse(cli([...args, '--dry-run'])).status, 'ready');
  await assert.rejects(lstat(path.join(consumer, 'rules-candidate')), {
    code: 'ENOENT',
  });
  assert.equal(
    JSON.parse(cli([...args, '--stage', 'rules-candidate'])).staged,
    true,
  );
  assert.equal(
    JSON.parse(
      cli(['rules', 'check', '--all', '--source', 'rules-candidate', '--json']),
    ).status,
    'ok',
  );
  assert.equal(
    await readFile(path.join(ruleTarget, 'sections/common.md'), 'utf8'),
    'Sample body.\n',
  );
  console.log(
    'Installed CLI: shared-source dry-run, receiver-local stage and all-profile check passed',
  );
  console.log(
    'Installed CLI: modular rules alias, generation, drift and slot repair passed',
  );
  console.log(
    'Installed CLI: doctor, dry-run, sync/check, conflicts, force, memory/link and overlap passed',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
