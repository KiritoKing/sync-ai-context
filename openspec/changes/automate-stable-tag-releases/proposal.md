## Why

A release currently requires a manual dispatch. A partial failure can leave a valid tag without a corresponding release.

## What Changes

- Accept explicit stable tags while retaining default-branch dispatch.
- Verify commit ancestry, tag identity and existing registry artifacts before continuing.

## Capabilities

### New Capabilities

### Modified Capabilities

- `oss-cli-release-automation` extends the supported release triggers and recovery behavior.

## Impact

GitHub Actions, release checks, tests and maintainer documentation. No change to installed CLI behavior.
