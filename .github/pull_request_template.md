## What and why

## How it was tested

- [ ] `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test`
- [ ] `pnpm build` and committed `dist/action.js`
- [ ] `node dist/cli.js .github/workflows --fail-on note` is clean

## Rules

- New or changed rule: a test for the finding, a test for the safe pattern it must not flag, and the line/column it points at.
- Does this change produce new findings on existing workflows? That is a breaking change for anyone running with `fail-on`.
