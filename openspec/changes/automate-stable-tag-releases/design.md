## Context

The existing workflow validates the package before creating a tag during dispatch. Pushed tags already exist and require a separate validation path.

## Goals / Non-Goals

Keep one verification pipeline with two explicit entry points. Do not publish on ordinary branch pushes or repair historical releases automatically.

## Decisions

Validate a strict stable version and require ancestry on the default branch. Confirm existing tags resolve to the verified commit. Preserve the job success gates. Use the npm CLI with provenance and retain support for the existing repository credential. On retry, compare the exact tarball with npm integrity metadata.

## Risks / Trade-offs

A maintainer must check publisher configuration separately. Registry outages and digest differences stop recovery. Reverting the workflow change restores dispatch-only releases.
