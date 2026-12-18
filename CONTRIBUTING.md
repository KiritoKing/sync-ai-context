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
- After release approval, push a stable `vX.Y.Z` tag at a reviewed commit reachable from the default branch. A push to a branch does not publish. Alternatively, dispatch `release.yml` on the default branch with `X.Y.Z`. The selected version is applied to the packaged manifest during verification.
- Both paths run tests, static checks, builds and consumer checks on the same tarball before publishing. A dispatch creates a missing tag after verification. An existing tag must resolve to the exact verified commit. The workflow never moves it.
- Use [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `KiritoKing/sync-ai-context` and `release.yml` with the npm CLI bundled with Node 24. The existing repository token can still serve as a fallback. A successful read of package metadata does not prove publish access.
- After a failure, keep the tag and check the failed job, registry version and GitHub release. For an npm PUT failure, check the trusted publisher or existing token's package write access before retrying. Re-run failed jobs from the original run to preserve its verified artifact. Do not dispatch the old version from a newer commit.
- If npm already has that version, this workflow continues to GitHub Release only if the registry SHA-512 matches the verified tarball. A different digest or unavailable registry stops the job. Confirm the installed version and provenance before reporting a release.
