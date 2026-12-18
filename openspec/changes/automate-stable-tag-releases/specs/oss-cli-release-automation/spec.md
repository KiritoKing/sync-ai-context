## ADDED Requirements

### Requirement: Stable releases require explicit intent
The system SHALL accept stable vX.Y.Z tags reachable from the default branch or explicit version dispatch on that branch.

#### Scenario: A stable tag is pushed
- **WHEN** the tag points to the verified default-branch commit
- **THEN** the workflow must reuse that tag and publish only after verification

#### Scenario: A branch or conflicting tag is pushed
- **WHEN** no stable tag or explicit dispatch is supplied, or the tag points elsewhere
- **THEN** publication must not run

#### Scenario: The registry version already exists
- **WHEN** retrying publication after npm accepted the package
- **THEN** skip npm publication and continue only for identical integrity metadata
