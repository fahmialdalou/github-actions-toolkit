# 3. A single bundled file, without @actions/core

Status: accepted

## Context

JavaScript actions run directly from the repository at the referenced commit, with no install step, so either `node_modules` is committed or the code is bundled. `@actions/core` is the usual helper for inputs, outputs and annotations, and brings its own dependency tree.

## Decision

Bundle `src/action.ts` with esbuild into `dist/action.js` and commit it. Read inputs from `INPUT_*`, and write workflow commands, `GITHUB_OUTPUT` and `GITHUB_STEP_SUMMARY` directly; the protocol is a few lines and documented. CI rebuilds the bundle and fails if it differs from the committed file.

## Consequences

- One reviewable file and one runtime dependency (`yaml`) in what users execute.
- The escaping rules for workflow commands are ours to get right. The first version missed that the plain report echoes workflow content and could carry a `::stop-commands::` of its own; it is now printed between random stop-commands markers, and `tests/action.test.ts` covers that case, the escaping, the summary and the output.
- Contributors must rebuild `dist/` with source changes; the CI check makes forgetting visible.
