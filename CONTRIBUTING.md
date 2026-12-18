# Contributing

See [Working together](COMMUNITY.md) (community workflow v0.1) for issue triage, ownership, review, handoff and release decisions. Follow the [code of conduct](CODE_OF_CONDUCT.md) and use the [security policy](SECURITY.md) for sensitive reports. Contributors can use ordinary Markdown issues and proposals with the development tools below. Maintainers can translate accepted proposals into OpenSpec artifacts.

## Prerequisites

- Node.js `>=18` for the installed CLI (Node 24 matches the development and CI environment)
- `pnpm`

## Setup

```bash
pnpm install
```

## OpenSpec Workflow (optional contributor tooling)

- Install the official OpenSpec CLI with Node.js `>=20.19.0`.
- Bootstrap or refresh the repo workflow with:

```bash
npx @fission-ai/openspec@latest init --tools codex
npx @fission-ai/openspec@latest update
```

- Package: `@fission-ai/openspec`
- Codex project skills are committed in `.codex/skills/`.
- Codex global prompts and commands are managed by the official OpenSpec CLI outside this repo, so run `openspec update` after upgrading the CLI.

## Development Workflow

1. Search issues and PRs, agree on scope and acceptance checks, and confirm ownership with a maintainer.
2. Create a focused feature branch.
3. Add or update rstest tests first and record the failing result.
4. Implement minimal changes required by tests.
5. Run checks locally:

```bash
pnpm run test
pnpm exec biome lint --diagnostic-level=error .
pnpm exec tsc --noEmit
pnpm run build
pnpm run check:oss
pnpm run check:badges
pnpm run check:package
```

The package check installs the built tarball in an isolated consumer, validates declarations, and exercises the CLI and schema. It requires registry read access for dependencies. CI repeats the consumer check under Node 18.20.8 to protect the advertised minimum runtime.

## Pull Request Checklist

- Tests cover behavior changes.
- No TypeScript type regressions.
- README and package metadata stay consistent with CLI behavior.
- If release behavior changes, update `.github/workflows/release.yml` and docs.
- Use the PR template, include the issue reference and current revision, report real checks and open risks, and document substantial assistant contributions and human verification.
- Review feedback against the latest revision. A maintainer owns the merge and release decision.

## Commit and Release

- Use clear, scoped commit messages.
- Official releases use the manually dispatched release workflow on the default branch with an explicit version.
- Tests, read-only static checks, build, package smoke checks and artifact upload must succeed before the tag is created. The publish job verifies the artifact checksum and publishes the verified tarball with provenance.
- If a release fails after tag creation, retain that tag, inspect the workflow and registry state, and agree on recovery before another release. Verify the installed registry version before marking the issue released.
