import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getEncoding } from 'js-tiktoken';
import type { CliIo } from './cli.js';
import {
  loadRules,
  loadRulesConfig,
  type RulesOptions,
} from './rules-config.js';
import { readOutput, writeOutput } from './rules-output.js';

const marker =
  /(<managed-section-start:|<\/managed-section-end:)([a-z][a-z0-9-]*>)?/g;
function managedSpans(text: string) {
  const spans: { start: number; end: number }[] = [];
  const seen = new Set<string>();
  let opened: { id: string; start: number } | undefined;
  for (const match of Array.from(text.matchAll(marker))) {
    const id = match[2]?.slice(0, -1);
    if (!id) throw new Error('Malformed managed marker');
    if (match[1] === '<managed-section-start:') {
      if (opened || seen.has(id))
        throw new Error('Nested or duplicate managed section: ' + id);
      opened = { id, start: match.index };
      seen.add(id);
    } else {
      if (!opened || opened.id !== id)
        throw new Error('Mismatched managed end: ' + id);
      spans.push({ start: opened.start, end: match.index + match[0].length });
      opened = undefined;
    }
  }
  if (opened) throw new Error('Unclosed managed section: ' + opened.id);
  return spans;
}

function compose(existing: string, blocks: string[], placement: string) {
  const spans = managedSpans(existing);
  const added = Math.max(0, blocks.length - spans.length);
  const offset = placement === 'head' ? added : 0;
  let previous = 0;
  let text = '';
  for (const [i, span] of Array.from(spans.entries())) {
    text += existing.slice(previous, span.start) + (blocks[i + offset] ?? '');
    previous = span.end;
  }
  text += existing.slice(previous);
  if (added && placement === 'head') {
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const rest = text.slice(bom.length);
    text =
      bom +
      blocks.slice(0, added).join('\n\n') +
      '\n' +
      (rest ? '\n' + rest : '');
  } else if (added) {
    const delimiter =
      !text || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    text += delimiter + blocks.slice(spans.length).join('\n\n') + '\n';
  }
  const actual = managedSpans(text);
  if (
    actual.length !== blocks.length ||
    actual.some((span, i) => text.slice(span.start, span.end) !== blocks[i])
  ) {
    throw new Error('Invalid rendered managed section order');
  }
  return text;
}

async function inspectRules(
  cwd: string,
  options: RulesOptions,
  overrides?: ReadonlyMap<string, string>,
) {
  const rules = await loadRules(cwd, options, overrides);
  const state = await readOutput(
    path.resolve(cwd, options.output ?? './AGENTS.md'),
    rules.configPath,
    rules.sectionDir,
  );
  const rendered = compose(state.text, rules.blocks, rules.placement);
  const tokens = getEncoding(rules.tokenizer).encode(rendered).length;
  if (tokens > rules.maxTokens)
    throw new Error(
      'Token budget exceeded: ' +
        tokens +
        ' > ' +
        rules.maxTokens +
        ' (' +
        rules.tokenizer +
        '), including unmanaged text',
    );
  return {
    rules,
    state,
    rendered,
    tokens,
    drift: !state.info || state.text !== rendered,
  };
}

export async function previewRules(
  cwd: string,
  options: RulesOptions,
  overrides?: ReadonlyMap<string, string>,
) {
  const { rules, state, rendered, tokens, drift } = await inspectRules(
    cwd,
    options,
    overrides,
  );
  return {
    profiles: rules.profiles,
    drift,
    exists: Boolean(state.info),
    tokens,
    maxTokens: rules.maxTokens,
    sha256: createHash('sha256').update(rendered).digest('hex'),
  };
}

export async function runRules(
  command: 'generate' | 'check',
  cwd: string,
  options: RulesOptions,
) {
  if (options.fix && command !== 'check')
    throw new Error('--fix is only valid with check');
  const { rules, state, rendered, tokens, drift } = await inspectRules(
    cwd,
    options,
  );
  const update = drift && (command === 'generate' || options.fix === true);
  if (update && !options.dryRun) await writeOutput(state, rendered);
  return {
    status: drift && !update ? 'drift' : 'ok',
    profile: rules.profile,
    sections: rules.sections,
    placement: rules.placement,
    output: state.requested,
    resolvedOutput: state.target,
    tokenizer: rules.tokenizer,
    tokens,
    maxTokens: rules.maxTokens,
    drift,
    updated: update && !options.dryRun,
    ...(options.dryRun ? { dryRun: true, wouldUpdate: update } : {}),
  };
}

const usage =
  'Usage: sync-ai-context rules <generate|check|sync> [--source <dir>] [--profile <name>] [-o|--output <file>] [--sections <ids>] [--placement <head|tail>] [--max-tokens <n>] [--tokenizer <o200k_base|cl100k_base>] [--json] [--fix] [--dry-run] [--all (check only)]';

export async function runRulesCli(
  args: string[],
  cwd: string,
  stdout: NonNullable<CliIo['stdout']>,
) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    stdout(usage);
    return 0;
  }
  const [command, ...rest] = args;
  if (command === 'sync') {
    const { runRulesSyncCli } = await import('./rules-sync.js');
    return runRulesSyncCli(rest, cwd, stdout);
  }
  if (command !== 'generate' && command !== 'check') throw new Error(usage);
  const { values } = parseArgs({
    args: rest,
    options: {
      source: { type: 'string' },
      profile: { type: 'string' },
      sections: { type: 'string' },
      output: { type: 'string', short: 'o' },
      placement: { type: 'string' },
      'max-tokens': { type: 'string' },
      tokenizer: { type: 'string' },
      fix: { type: 'boolean' },
      json: { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      all: { type: 'boolean' },
    },
  });
  if (values.help) {
    stdout(usage);
    return 0;
  }
  if (values.all) {
    if (
      command !== 'check' ||
      values.profile ||
      values.sections ||
      values.output ||
      values.placement ||
      values['max-tokens'] ||
      values.tokenizer ||
      values.fix ||
      values['dry-run']
    ) {
      throw new Error(
        '--all is read-only check of the configured profiles; use --source and --json',
      );
    }
    const config = await loadRulesConfig(cwd, values.source);
    const dir = config.dir;
    const profiles: Record<
      string,
      { sha256: string; tokens: number; maxTokens: number; drift: boolean }
    > = {};
    for (const profile of Object.keys(config.profiles)) {
      if (!/^[a-z][a-z0-9-]*$/.test(profile))
        throw new Error('Unsafe profile name: ' + profile);
      const output = path.join(
        dir,
        'generated',
        profile === 'default' ? '' : profile,
        'AGENTS.md',
      );
      const item = await previewRules(cwd, { source: dir, profile, output });
      profiles[profile] = {
        sha256: item.sha256,
        tokens: item.tokens,
        maxTokens: item.maxTokens,
        drift: item.drift,
      };
    }
    const drift = Object.values(profiles).some((item) => item.drift);
    const result = { status: drift ? 'drift' : 'ok', profiles };
    stdout(
      values.json
        ? JSON.stringify(result)
        : result.status +
            ': ' +
            Object.keys(profiles).length +
            ' configured profiles',
    );
    return drift ? 1 : 0;
  }
  const result = await runRules(command, cwd, {
    ...values,
    maxTokens: values['max-tokens'],
    dryRun: values['dry-run'],
  });
  const status = result.updated ? 'updated' : result.status;
  stdout(
    values.json
      ? JSON.stringify(result)
      : status +
          ': ' +
          JSON.stringify(result.output) +
          ' (' +
          result.profile +
          ', ' +
          result.tokens +
          '/' +
          result.maxTokens +
          ' tokens, ' +
          result.tokenizer +
          ')' +
          (result.dryRun ? ' [dry-run]' : ''),
  );
  return result.status === 'drift' ? 1 : 0;
}
