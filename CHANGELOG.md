# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog and this project follows Semantic Versioning.

## [Unreleased]

## [1.2.0] - 2026-12-24

### Added

- Generate and check modular rules snapshots offline with profile-controlled sections, token budgets, managed markers, dry runs, and drift repair ([#5](https://github.com/KiritoKing/sync-ai-context/pull/5)).
- Stage allowlisted shared rule sources in an isolated receiver candidate while preserving device-local sections and regenerating every configured profile ([#5](https://github.com/KiritoKing/sync-ai-context/pull/5)).
- Support the `sync-ai-context` command alongside `context-sync`.
- Stable version tags now trigger verified npm and GitHub releases. Retries check the registry artifact before publishing.
- Open-source metadata baseline and release automation documentation.
- Open-source metadata baseline and release automation documentation.

### Fixed

- Support configurations containing only named rules profiles when checking all snapshots and staging shared sources ([#5](https://github.com/KiritoKing/sync-ai-context/pull/5)).

## [1.1.2] - 2026-12-19

### Fixed

- Report unmanaged symlinks and empty directories in copy drift, preserve existing targets when copying fails, and refuse overlapping source and target paths even with force.
- Create relative links from the actual parent directory and check their resolved, accessible destinations.
- Restore strict TypeScript NodeNext and Node16 declaration resolution, including the CLI subpath ([#2](https://github.com/KiritoKing/sync-ai-context/issues/2)).
- Restore Node 18 CLI runtime compatibility with an Inquirer release that supports Node 18.
- Correct the Schema URL and ID and use the supported Copilot project skills directory. Existing configurations keep their paths.

### Changed

- Release dispatch requires an explicit version on the default branch; run tests, build and clean tarball verification before creating a tag, then publish the verified artifact with provenance.
- Include the JSON Schema in the package for offline validation.
- Add a community guide, issue forms and PR checklist with explicit ownership and verification.
