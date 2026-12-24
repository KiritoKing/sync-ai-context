import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parseDocument } from 'yaml';
import { containsPath, pathExists, resolveEntryPath } from './fs-utils.js';
import { loadRulesConfig, readRegularFile, ruleId } from './rules-config.js';
import { previewRules, runRules } from './rules.js';

const hash = (value: string | Buffer) =>
  createHash('sha256').update(value).digest('hex');

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Expected a JSON object');
  return value as Record<string, unknown>;
}

function strictJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  if (doc.errors.length || doc.warnings.length)
    throw new Error('Invalid or duplicate JSON keys');
  return value;
}
async function readManifest(file: string): Promise<string[]> {
  const manifest = object(strictJson((await readRegularFile(file)).text));
  if (
    manifest.version !== 1 ||
    Object.keys(manifest).sort().join(',') !== 'domains,version'
  ) {
    throw new Error('Invalid rules manifest version or fields');
  }
  const domains = object(manifest.domains);
  const ids = new Set<string>();
  for (const [domain, sections] of Object.entries(domains)) {
    if (!ruleId.test(domain) || !Array.isArray(sections) || !sections.length)
      throw new Error('Invalid rule domain or allowlist');
    for (const id of sections) {
      if (typeof id !== 'string' || !ruleId.test(id) || ids.has(id))
        throw new Error('Invalid or duplicate allowed section');
      ids.add(id);
    }
  }
  if (!ids.size) throw new Error('Empty rules allowlist');
  return Array.from(ids).sort();
}

async function plainDirectory(dir: string) {
  if (!(await fs.lstat(dir)).isDirectory())
    throw new Error('Expected a plain directory: ' + dir);
  return fs.realpath(dir);
}

async function files(dir: string, ids: string[]) {
  const sections = await plainDirectory(path.join(dir, 'sections'));
  if (!containsPath(dir, sections))
    throw new Error('Sections escape the rules root');
  const values = new Map<string, string>();
  for (const id of ids) {
    const file = await readRegularFile(path.join(sections, id + '.md'));
    if (file.info.nlink !== 1)
      throw new Error('Shared rule must not be hardlinked: ' + id);
    values.set(id, file.text);
  }
  return values;
}

function hashes(values: ReadonlyMap<string, string>) {
  return Object.fromEntries(
    Array.from(values, ([name, value]) => [name, hash(value)]),
  );
}

function expectedHashes(raw: string | undefined, ids: string[]) {
  if (raw === undefined) return undefined;
  const data = object(strictJson(raw));
  if (
    Object.keys(data).sort().join(',') !== ids.join(',') ||
    Object.values(data).some(
      (value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value),
    )
  ) {
    throw new Error(
      'Expected hashes must cover exactly the authorized sections',
    );
  }
  return data;
}

// Include local device-owned inputs and outputs in the precondition. The source
// pack never includes them. A staged copy must contain only regular files/dirs.
async function treeHash(root: string) {
  const records: string[] = [
    JSON.stringify(['.', 'dir', (await fs.stat(root)).mode & 0o777]),
  ];
  async function visit(dir: string) {
    const entries = (await fs.readdir(dir)).sort();
    for (const name of entries) {
      const file = path.join(dir, name);
      const info = await fs.lstat(file);
      const relative = path.relative(root, file);
      if (info.isDirectory()) {
        records.push(JSON.stringify([relative, 'dir', info.mode & 0o777]));
        await visit(file);
      } else if (info.isFile() && info.nlink === 1) {
        records.push(
          JSON.stringify([
            relative,
            'file',
            info.mode & 0o777,
            hash(await fs.readFile(file)),
          ]),
        );
      } else {
        throw new Error(
          'Rules staging requires regular local files and directories: ' +
            relative,
        );
      }
    }
  }
  await visit(root);
  return hash(records.join('\n'));
}

function profileOutput(dir: string, profile: string) {
  if (!ruleId.test(profile))
    throw new Error('Unsafe profile name for rules sync: ' + profile);
  return path.join(
    dir,
    'generated',
    profile === 'default' ? '' : profile,
    'AGENTS.md',
  );
}

export async function runRulesSyncCli(
  args: string[],
  cwd: string,
  stdout: (text: string) => void,
) {
  const { values } = parseArgs({
    args,
    options: {
      source: { type: 'string' },
      target: { type: 'string' },
      manifest: { type: 'string' },
      expected: { type: 'string' },
      stage: { type: 'string' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    stdout(
      'Usage: sync-ai-context rules sync --source <rules-root> --target <rules-root> --manifest <file> [--expected <section-hash JSON>] (--dry-run | --stage <new-directory>)',
    );
    return 0;
  }
  if (
    !values.source ||
    !values.target ||
    !values.manifest ||
    Boolean(values.stage) === Boolean(values['dry-run'])
  ) {
    throw new Error(
      'rules sync requires source, target, manifest and exactly one of --dry-run or --stage',
    );
  }
  const source = await plainDirectory(path.resolve(cwd, values.source));
  const target = await plainDirectory(path.resolve(cwd, values.target));
  if (containsPath(source, target) || containsPath(target, source))
    throw new Error('Rules roots must be independent');
  const ids = await readManifest(path.resolve(cwd, values.manifest));
  const beforeTree = await treeHash(target);
  const incoming = await files(source, ids);
  const before = hashes(await files(target, ids));
  const after = hashes(incoming);
  const expected = expectedHashes(values.expected, ids);
  const changed = ids.filter((id) => before[id] !== after[id]);
  const conflicts = ids.filter(
    (id) => before[id] !== (expected ? expected[id] : after[id]),
  );
  if (conflicts.length) {
    stdout(
      JSON.stringify({
        status: 'conflict',
        changed,
        conflicts,
        before,
        after,
        staged: false,
      }),
    );
    return 1;
  }
  const config = await loadRulesConfig(target, target);
  const profiles = Object.keys(config.profiles);
  const summaries: Record<
    string,
    {
      before: { sha256: string; tokens: number; maxTokens: number };
      after: { sha256: string; tokens: number; maxTokens: number };
    }
  > = {};
  for (const profile of profiles) {
    const options = {
      source: target,
      profile,
      output: profileOutput(target, profile),
    };
    const current = await previewRules(target, options);
    if (current.drift) throw new Error('Receiver snapshot drift: ' + profile);
    const next = await previewRules(target, options, incoming);
    summaries[profile] = {
      before: {
        sha256: current.sha256,
        tokens: current.tokens,
        maxTokens: current.maxTokens,
      },
      after: {
        sha256: next.sha256,
        tokens: next.tokens,
        maxTokens: next.maxTokens,
      },
    };
  }
  if (
    beforeTree !== (await treeHash(target)) ||
    JSON.stringify(after) !== JSON.stringify(hashes(await files(source, ids)))
  ) {
    throw new Error('Rules changed during planning');
  }
  let staged = false;
  if (values.stage) {
    const stage = await resolveEntryPath(path.resolve(cwd, values.stage));
    if (
      containsPath(source, stage) ||
      containsPath(stage, source) ||
      containsPath(target, stage) ||
      containsPath(stage, target) ||
      (await pathExists(stage))
    )
      throw new Error('Stage must be a new independent directory');
    if (changed.length) {
      await fs.mkdir(stage, { mode: 0o700 });
      for (const entry of await fs.readdir(target)) {
        await fs.cp(path.join(target, entry), path.join(stage, entry), {
          recursive: true,
          preserveTimestamps: true,
          force: false,
          errorOnExist: true,
        });
      }
      await fs.chmod(stage, (await fs.stat(target)).mode & 0o777);
      if (
        (await treeHash(stage)) !== beforeTree ||
        (await treeHash(target)) !== beforeTree
      )
        throw new Error('Receiver changed during staging');
      // This copy belongs to the receiver. Only explicitly authorized sections are updated.
      for (const id of changed) {
        const text = incoming.get(id);
        if (text === undefined)
          throw new Error('Missing staged section: ' + id);
        await fs.writeFile(
          path.join(stage, 'sections', id + '.md'),
          text,
          'utf8',
        );
      }
      for (const profile of profiles) {
        const options = {
          source: stage,
          profile,
          output: profileOutput(stage, profile),
        };
        await runRules('generate', stage, options);
        const result = await previewRules(stage, options);
        if (result.drift || result.sha256 !== summaries[profile].after.sha256)
          throw new Error('Staged snapshot mismatch: ' + profile);
      }
      if (
        JSON.stringify(hashes(await files(stage, ids))) !==
          JSON.stringify(after) ||
        (await treeHash(target)) !== beforeTree ||
        JSON.stringify(hashes(await files(source, ids))) !==
          JSON.stringify(after)
      )
        throw new Error('Rules changed during staging');
      staged = true;
    }
  }
  stdout(
    JSON.stringify({
      status: changed.length ? 'ready' : 'unchanged',
      changed,
      conflicts,
      before,
      after,
      profiles: summaries,
      staged,
    }),
  );
  return 0;
}
