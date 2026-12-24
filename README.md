# sync-ai-context

[![CI](https://github.com/KiritoKing/sync-ai-context/actions/workflows/ci.yml/badge.svg)](https://github.com/KiritoKing/sync-ai-context/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/sync-ai-context.svg)](https://www.npmjs.com/package/sync-ai-context)
[![npm downloads](https://img.shields.io/npm/dm/sync-ai-context.svg)](https://www.npmjs.com/package/sync-ai-context)
[![License](https://img.shields.io/github/license/KiritoKing/sync-ai-context.svg)](./LICENSE)
[![Provenance](https://github.com/KiritoKing/sync-ai-context/actions/workflows/release.yml/badge.svg)](https://github.com/KiritoKing/sync-ai-context/actions/workflows/release.yml)

Config-driven context sync for AI tools with a single source of truth.

中文文档: [README.zh-CN.md](./README.zh-CN.md)

## Features

- `source.kind=canonical|tool` as single source
- optional `memoryPath` sync for a single memory file such as `AGENTS.md` or `CLAUDE.md`
- `link` and `copy` target modes
- `init`, `sync`, `check`, `doctor` commands
- Offline modular AGENTS.md snapshots with managed sections and token budgets
- `--dry-run` and `--force` conflict strategy
- Explicit CI releases with verified package artifacts and provenance

## Install

```bash
npm install -g sync-ai-context
```

Or run without global install:

```bash
npx sync-ai-context sync --dry-run
```

## Quick Start

Create `context-sync.config.json`:

```json
{
  "$schema": "https://raw.githubusercontent.com/KiritoKing/sync-ai-context/main/context-sync.schema.json",
  "source": {
    "kind": "tool",
    "tool": "claude",
    "skillsPath": ".claude/skills",
    "memoryPath": "CLAUDE.md"
  },
  "targets": {
    "codex": {
      "skillsPath": ".agents/skills",
      "memoryPath": "AGENTS.md",
      "mode": "link"
    },
    "cursor": {
      "skillsPath": ".cursor/skills",
      "memoryPath": ".cursor/rules/project.mdc",
      "mode": "copy"
    },
    "copilot": {
      "skillsPath": ".github/skills",
      "memoryPath": ".github/copilot-instructions.md",
      "mode": "copy"
    }
  }
}
```

Run sync:

```bash
context-sync sync
```

## Init Command

Use the interactive bootstrap command to generate config in one shot:

```bash
context-sync init
```

What `init` provides:
- choose `source.kind=canonical|tool`
- select common target tools (multi-select)
- apply target mode strategy (`preset` / `link` / `copy`)
- write `$schema` automatically for editor autocomplete and validation
- protect existing config with overwrite confirmation

The Copilot preset uses `.github/skills` and `.github/copilot-instructions.md`. See [GitHub’s supported project skill locations](https://docs.github.com/en/copilot/concepts/customizations/agent-skills). Existing configs continue to use their specified paths. The CLI reports legacy schema URLs and the previous Copilot path, `.github/instructions/skills`, so users can update them manually when convenient.

You can also set custom config location:

```bash
context-sync init --config configs/dev-context.json
```

## CLI Reference

```bash
# interactive config bootstrap
context-sync init

# sync all targets
context-sync sync

# sync one target
context-sync sync --target codex

# dry-run without writing files
context-sync sync --dry-run

# force overwrite on conflicts
context-sync sync --force

# verify target integrity
context-sync check

# basic health checks
context-sync doctor
```

## Modular rules snapshots

Rules are generated offline from either a repository root containing `rules/config.yaml` or the directory containing `config.yaml`. For example:

```yaml
version: 1
defaults:
  profile: default
  placement: tail
  max_tokens: 2000
  tokenizer: o200k_base
profiles:
  default:
    sections: [common]
  extended:
    sections: [common, extra]
```

Put Markdown bodies in `rules/sections/common.md` and `rules/sections/extra.md`.
Use one output per profile:

```bash
sync-ai-context rules generate --source . --profile default -o AGENTS.md
sync-ai-context rules check --source . --profile default -o AGENTS.md --json
sync-ai-context rules check --source . --profile default -o AGENTS.md --fix
sync-ai-context rules generate --source . --profile extended -o other/AGENTS.md --dry-run
```

`context-sync rules` is an equivalent command. The explicit section order controls the snapshot. Omitted `sections` or `["*"]` selects all files in lexical order. `--sections <ids>` restricts selection to the selected profile. `--placement head|tail`, `--max-tokens <n>` and `--tokenizer o200k_base|cl100k_base` override defaults. Configurations with only named profiles can omit `defaults.profile`. Select a name explicitly for individual generation and checks. `rules check --all` and `rules sync` enumerate every configured profile.

The full rendered document, including custom text, must fit the offline token budget. Check reports drift with exit code 1 without writing. Check with `--fix` and generate preserve bytes outside managed markers, reuse existing managed slots, and refuse malformed markers or rule-source destinations. An unchanged snapshot is left untouched. Dry-run computes the result without writing it. Explicit output symlinks must resolve to an existing file. If concurrent writers collide, inspect the destination before retrying; a lock left by an interrupted writer requires manual inspection.

For a migration from another rules generator, generate in a private disposable directory and compare bytes and token counts before selecting the new writer. Keep the previous entrypoint available during the compatibility period. Do not configure memory copy sync to overwrite the same managed snapshot.

### Shared sources across devices

Keep one authorized publisher of shared sections and a separate profile configuration on each device. Use an explicit deployment-local JSON allowlist by domain, for example:

```json
{"version": 1, "domains": {"personal": ["common"]}}
```

The source and receiver must be separate rules roots (directories containing `sections/`); the receiver also contains its own `config.yaml` and `generated/` snapshots. Each section may belong to only one authorized domain. At initialization, all selected source and receiver hashes must agree. Save the returned section SHA-256 map as the deployment baseline. After an authorized change, pass the prior receiver hashes explicitly:

```bash
sync-ai-context rules sync --source publisher/rules --target receiver/rules \
  --manifest approved-rules.json --expected '{"common":"<previous-sha256>"}' --dry-run
sync-ai-context rules sync --source publisher/rules --target receiver/rules \
  --manifest approved-rules.json --expected '{"common":"<previous-sha256>"}' --stage receiver-candidate
sync-ai-context rules check --all --source receiver-candidate --json
```

Dry-run reports the exact shared differences, conflicts and projected per-profile hashes/token counts without creating directories or files. Staging creates a new independent candidate from the receiver tree, updates only allowed source fragments, and regenerates every receiver profile. The live receiver is untouched. A deployment controller must independently verify the same approved allowlist on both ends, transport only the allowed source files, verify the receiver precondition again before exchanging the local candidate, and keep the receiver's prior tree for rollback. Existing receiver drift or unapproved sections fail closed; unchanged input produces no stage. Never transfer a receiver's generated snapshots or private device overlays as shared source. `rules check --all` verifies every configured snapshot at the conventional `generated/<profile>/AGENTS.md` path (default uses `generated/AGENTS.md`).

## JSON Schema

The official schema is committed at:
- `context-sync.schema.json` (repo root and installed package, for offline validation)

Recommended schema URL styles:
- main branch (always latest):
  - `https://raw.githubusercontent.com/KiritoKing/sync-ai-context/main/context-sync.schema.json`
- versioned tag (stable for production):
  - `https://raw.githubusercontent.com/KiritoKing/sync-ai-context/<tag>/context-sync.schema.json`

## Behavior Semantics

### source.kind

- `canonical`: use an independent source directory as the only source.
- `tool`: use a tool directory directly as the only source.
- `memoryPath` is optional on both source and target. When configured on both sides, `sync/check/doctor` include that single file in addition to `skillsPath`.

### target mode

- `link` mode:
  - creates a relative symlink from the actual target parent to the resolved source, including when a parent is itself a symlink
  - `check` verifies the real destination and accessibility; wrong or dangling links report `symlink mismatch`; inaccessible sources also fail
- `copy` mode:
  - copies the configured source tree/file to the target path
  - `check` fails with `copy drift` when files, directories or symlink entries differ (`modified/missing/extra`), or when the configured memory file differs
  - ordinary sync protects extra or changed entries, including unmanaged symlinks and empty directories; links within source trees are copied as links

### scope

- current scope is `skillsPath` plus one optional `memoryPath`
- directory-level `rules/` mapping is not part of the current release

### conflict strategy

- `--dry-run`: preview actions, no filesystem writes
- `--force`: allow replacing conflicting target state; linked external contents are preserved when the symlink entry is replaced
- Identical or nested source/target roots, aliases that overlap them, and overlapping selected targets are rejected before writing, even with `--force`. Omit a tool source from its own targets.
- Replacements are prepared before moving the existing target and the previous entry is restored if installation fails. Keep source and target paths stable while a sync is running.

## Programmatic API

```ts
import { checkContext, loadConfigFromFile, syncContext } from 'sync-ai-context';

const config = await loadConfigFromFile(process.cwd());
await syncContext({ config, dryRun: false, force: false });
await checkContext({ config });
```

## Development

```bash
pnpm install
pnpm run test
pnpm exec biome lint --diagnostic-level=error .
pnpm exec tsc --noEmit
pnpm run build
pnpm run check:oss
pnpm run check:badges
pnpm run check:package
```

## Release and Provenance

- Pushing a stable `vX.Y.Z` tag on a commit reachable from the default branch starts [the release workflow](.github/workflows/release.yml). Branch pushes only run CI. Maintainers may also dispatch it on the default branch with `X.Y.Z`.
- Verification tests, builds and clean-installs the versioned tarball. The workflow confirms the tag or creates a missing tag after verification for manual runs. It verifies the checksum and publishes the same tarball with provenance.
- The package check covers TypeScript NodeNext, Node16 and Bundler resolution, positive calls and expected type errors. CI also runs the installed CLI with Node 18.20.8, in addition to Node 24.
- A failed verification blocks publication. Keep existing tags and follow the [recovery steps](CONTRIBUTING.md#commit-and-release) before retrying.
- The `Provenance` badge indicates pipeline-backed release execution status.

## Badge Maintenance Policy

- Required badges: `CI`, `npm version`, `npm downloads`, `License`, `Provenance`.
- CI validates badge presence via `pnpm run check:badges`.
- If a badge link or data source is invalid, CI should fail before release.

## Contributing

See [CONTRIBUTING.md](./CONTRIBUTING.md), [COMMUNITY.md](./COMMUNITY.md) and [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## Security

See [SECURITY.md](./SECURITY.md).

## Changelog

See [CHANGELOG.md](./CHANGELOG.md).

## License

MIT, see [LICENSE](./LICENSE).
