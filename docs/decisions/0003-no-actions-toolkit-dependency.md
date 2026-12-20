# 3. A single bundled file, without @actions/core

Status: accepted

## Context

JavaScript actions run directly from the repository at the referenced commit, with no install step, so either `node_modules` is committed or the code is bundled. `@actions/core` is the usual helper for inputs, outputs and annotations, and brings its own dependency tree.

## Decision

Bundle `src/action.ts` with esbuild into `dist/action.js` and commit it. Read inputs from `INPUT_*`, and write workflow commands, `GITHUB_OUTPUT` and `GITHUB_STEP_SUMMARY` directly; the protocol is a few lines and documented. CI rebuilds the bundle and fails if it differs from the committed file.

## Consequences

- One reviewable file and one runtime dependency (`yaml`) in what users execute.
- The escaping rules for workflow commands are ours to get right; they are covered by the action code path and documented in the architecture notes.
- Contributors must rebuild `dist/` with source changes; the CI check makes forgetting visible.
