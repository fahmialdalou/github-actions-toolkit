# Contributing

## Checks

```bash
pnpm install
pnpm format:check && pnpm lint && pnpm typecheck && pnpm test
pnpm build
node dist/cli.js .github/workflows --fail-on note
```

`dist/action.js` is committed because a JavaScript action runs without an install step. Rebuild and commit it with any change under `src/`; CI fails when it differs from the source.

## Adding a rule

1. Add it to `RULES` in `src/rules/index.ts` with an `id`, a severity, a one-line `title`, and `help` that says why it matters and how to fix it. The help text is what users see in SARIF.
2. Work on the `Workflow` model, not on raw text, and report the most specific node (`workflow.locate(node)`), so the annotation lands on the line to change.
3. Add tests in `tests/rules.test.ts`: the finding with its line, and the safe version that must stay silent. False positives cost more trust than misses.
4. Add the rule to the README table.

Severity guide: `error` for something an outside contributor can exploit, `warning` for something that widens the blast radius, `note` for hygiene.

## Reusable workflows

Every workflow here must pass `wfguard --fail-on note`. Pin new actions with `node dist/cli.js pin --write`, pass inputs to scripts through `env`, and declare permissions per job.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/). Releases follow semantic versioning; a new finding on previously clean workflows is a minor release at least and is called out in `CHANGELOG.md`.
