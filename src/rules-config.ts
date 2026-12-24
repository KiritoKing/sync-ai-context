import fs from 'node:fs/promises';
import path from 'node:path';
import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import { pathExists } from './fs-utils.js';

export interface RulesOptions {
  source?: string;
  profile?: string;
  sections?: string;
  output?: string;
  placement?: string;
  maxTokens?: string;
  tokenizer?: string;
  fix?: boolean;
  dryRun?: boolean;
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const ruleId = /^[a-z][a-z0-9-]*$/;
export const markerPrefix = /<managed-section-start:|<\/managed-section-end:/;
export const ruleSpace =
  /^[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\uFEFF]+|[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\uFEFF]+$/g;

export async function readRegularFile(file: string) {
  const info = await fs.lstat(file);
  if (!info.isFile()) throw new Error('Expected a regular file: ' + file);
  const handle = await fs.open(file, 'r');
  try {
    const opened = await handle.stat();
    const same = (a: typeof info, b: typeof info) =>
      a.dev === b.dev &&
      a.ino === b.ino &&
      a.mode === b.mode &&
      a.size === b.size &&
      a.mtimeMs === b.mtimeMs;
    if (!same(info, opened))
      throw new Error('File changed before reading: ' + file);
    const text = decoder.decode(await handle.readFile());
    if (!same(opened, await handle.stat()))
      throw new Error('File changed while reading: ' + file);
    return { info, text };
  } finally {
    await handle.close();
  }
}

function mapping(
  value: unknown,
  name: string,
  fields?: string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    throw new Error(name + ' must be a mapping');
  }
  const result = value as Record<string, unknown>;
  for (const key of Object.keys(result)) {
    if (fields && !fields.includes(key))
      throw new Error('Unknown ' + name + ' field: ' + key);
  }
  return result;
}

function stringSetting(value: unknown, name: string, fallback: string): string {
  if (value == null) return fallback;
  if (typeof value !== 'string') throw new Error(name + ' must be a string');
  return value;
}

function selectSections(
  profile: unknown,
  available: string[],
  name: string,
): string[] {
  if (profile === undefined) return available;
  if (!Array.isArray(profile) || !profile.length)
    throw new Error(name + ' sections must be a nonempty array');
  if (profile.length === 1 && profile[0] === '*') return available;
  const seen = new Set<string>();
  for (const id of profile) {
    if (typeof id !== 'string' || !available.includes(id))
      throw new Error('Unknown section in ' + name);
    if (seen.has(id))
      throw new Error('Duplicate section in ' + name + ': ' + id);
    seen.add(id);
  }
  return Array.from(seen);
}

function validateYamlKeys(node: unknown): void {
  if (isMap(node)) {
    for (const pair of node.items) {
      if (!isScalar(pair.key) || typeof pair.key.value !== 'string')
        throw new Error('Expected a string YAML key');
      validateYamlKeys(pair.value);
    }
  } else if (isSeq(node)) {
    for (const item of node.items) validateYamlKeys(item);
  }
}

export async function loadRulesConfig(cwd: string, sourcePath?: string) {
  const source = path.resolve(cwd, sourcePath ?? '.');
  const nested = path.join(source, 'rules', 'config.yaml');
  const dir = (await pathExists(nested)) ? path.dirname(nested) : source;
  const configPath = await fs.realpath(path.join(dir, 'config.yaml'));
  const { text } = await readRegularFile(configPath);
  const doc = parseDocument(text, { uniqueKeys: true, strict: true });
  if (doc.errors.length || doc.warnings.length)
    throw new Error('Invalid config.yaml');
  validateYamlKeys(doc.contents);
  const config = mapping(doc.toJS(), 'config', [
    'version',
    'defaults',
    'profiles',
  ]);
  if (config.version !== 1) throw new Error('version must be 1');
  const defaults = mapping(config.defaults ?? {}, 'defaults', [
    'profile',
    'placement',
    'max_tokens',
    'tokenizer',
  ]);
  const profiles = mapping(config.profiles, 'profiles');
  if (!Object.keys(profiles).length)
    throw new Error('profiles must be a nonempty mapping');
  // Validate every definition even when only one profile is selected.
  for (const [name, value] of Object.entries(profiles)) {
    const definition = mapping(value, 'profile ' + name, ['sections']);
    const ids = definition.sections;
    if (
      ids !== undefined &&
      (!Array.isArray(ids) ||
        !ids.length ||
        ids.some((id) => typeof id !== 'string'))
    ) {
      throw new Error(
        'Profile ' + name + ' sections must be a nonempty string array',
      );
    }
  }
  const defaultProfile = stringSetting(
    defaults.profile,
    'defaults.profile',
    'default',
  );
  return { dir, configPath, defaults, profiles, defaultProfile };
}

export async function loadRules(
  cwd: string,
  options: RulesOptions,
  overrides?: ReadonlyMap<string, string>,
) {
  const { dir, configPath, defaults, profiles, defaultProfile } =
    await loadRulesConfig(cwd, options.source);
  const defaultPlacement = stringSetting(
    defaults.placement,
    'defaults.placement',
    'tail',
  );
  const defaultTokenizer = stringSetting(
    defaults.tokenizer,
    'defaults.tokenizer',
    'o200k_base',
  );
  if (
    defaults.max_tokens != null &&
    !['string', 'number', 'boolean'].includes(typeof defaults.max_tokens)
  ) {
    throw new Error('defaults.max_tokens must be a positive integer');
  }
  const profile = options.profile ?? defaultProfile;
  if (!Object.hasOwn(profiles, profile))
    throw new Error('Unknown or invalid profile: ' + profile);
  const placement = options.placement ?? defaultPlacement;
  if (placement !== 'head' && placement !== 'tail')
    throw new Error('placement must be head or tail');
  const tokenizer = options.tokenizer ?? defaultTokenizer;
  if (tokenizer !== 'o200k_base' && tokenizer !== 'cl100k_base')
    throw new Error('Unsupported tokenizer: ' + tokenizer);
  const budget = options.maxTokens ?? defaults.max_tokens ?? 2000;
  if (
    !['string', 'number', 'boolean'].includes(typeof budget) ||
    !Number.isSafeInteger(Number(budget)) ||
    Number(budget) <= 0
  ) {
    throw new Error('max-tokens must be a positive integer');
  }
  const maxTokens = Number(budget);
  const sectionDir = path.join(dir, 'sections');
  if (!(await fs.lstat(sectionDir)).isDirectory())
    throw new Error('sections must be a directory without a symlink');
  const available = (await fs.readdir(sectionDir))
    .filter((n) => n.endsWith('.md'))
    .map((n) => n.slice(0, -3))
    .sort();
  if (!available.length || available.some((id) => !ruleId.test(id)))
    throw new Error('Invalid or missing rule sections');
  const definition = mapping(profiles[profile], 'profile');
  let sections = selectSections(definition.sections, available, profile);
  if (options.sections !== undefined) {
    const filter = selectSections(
      options.sections.split(',').map((id) => id.replace(ruleSpace, '')),
      available,
      '--sections',
    );
    if (options.sections.replace(ruleSpace, '') !== '*') {
      if (filter.some((id) => !sections.includes(id)))
        throw new Error('Section is outside profile ' + profile);
      sections = sections.filter((id) => filter.includes(id));
    }
  }
  const blocks: string[] = [];
  for (const id of sections) {
    const raw =
      overrides?.get(id) ??
      (await readRegularFile(path.join(sectionDir, id + '.md'))).text;
    const body = raw
      .replaceAll('\r\n', '\n')
      .replace(
        /[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\uFEFF]+$/,
        '',
      );
    if (!body || markerPrefix.test(body))
      throw new Error('Empty section or reserved marker: ' + id);
    blocks.push(
      '<managed-section-start:' +
        id +
        '>\n' +
        body +
        '\n</managed-section-end:' +
        id +
        '>',
    );
  }
  return {
    configPath,
    sectionDir,
    profiles: Object.keys(profiles),
    profile,
    placement,
    tokenizer: tokenizer as 'o200k_base' | 'cl100k_base',
    maxTokens,
    sections,
    blocks,
  };
}
