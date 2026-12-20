# 2. Require full commit SHAs, keep the tag as a comment

Status: accepted

## Context

A tag (`@v4`) or branch (`@main`) can be moved to different code by whoever controls the action's repository, or by an attacker who compromises it. In March 2025 the tags of `tj-actions/changed-files` were rewritten to code that printed CI secrets into public logs; every workflow using a tag ran it. A full 40-character SHA cannot be moved. Short SHAs can collide with a branch or tag name, and GitHub resolves them, so they are not accepted.

## Decision

`unpinned-action` is an `error`. `wfguard pin` rewrites references to SHAs and appends the original ref as a comment (`@<sha> # v4`), the format Dependabot reads and updates. Docker images need an `@sha256:` digest. Local actions (`./…`) are exempt because they come from the same commit as the workflow.

## Consequences

- Upgrades become explicit pull requests (Dependabot), which is the point: a change in third-party code that runs with your token gets reviewed.
- A SHA does not make the pinned code safe, only fixed. The README says so.
- Reusable workflows in this repository are called by SHA too; `workflow-security.yml` checks out the action from `job.workflow_repository` at `job.workflow_sha`, and fails if they are empty, so the linter is pinned with the workflow that runs it.
