# Architecture

wfguard is a small pipeline: find files, parse each into a model, run rules, filter suppressions, format. The same core serves the CLI and the GitHub Action.

```mermaid
flowchart TB
  subgraph entry [Entry points]
    cli["src/cli.ts → run.ts<br/>argument parsing, exit codes"]
    action["src/action.ts<br/>INPUT_* env, annotations, summary"]
  end
  subgraph core [Core]
    lint["lint.ts<br/>collectFiles, lintSource, failed"]
    wf["workflow.ts<br/>Workflow / Job / Step model"]
    rules["rules/index.ts<br/>RULES[]"]
    report["report.ts<br/>text, JSON, SARIF"]
    pin["pin.ts<br/>resolver + source rewrite"]
  end
  cli --> lint
  cli --> pin
  action --> lint
  lint --> wf
  lint --> rules
  rules --> wf
  cli --> report
  action --> report
```

## Parsing

`Workflow.parse` uses the `yaml` package's `parseDocument` with a `LineCounter`, so every node keeps its source range. GitHub accepts YAML anchors, aliases and `<<` merge keys, so before modelling, every alias is replaced by the node it refers to and merges are applied; a finding in an aliased block points at the anchor, which is where the fix goes. The model exposes triggers (normalising the three shapes of `on:`: string, list, map), jobs (with the job-key node, `uses`, and steps), and step fields (`uses`, `run`, `with`). Rules receive this model and the raw nodes, and call `workflow.locate(node)` to turn a node into a line and column.

A file that is not valid YAML, or not a mapping, becomes a parse error in the result rather than an exception. Parse errors always fail the run, whatever `--fail-on` says: an unreadable workflow is not a clean one.

## Rules

Each rule is data plus a pure function: `{ id, severity, title, help, check(workflow) → Finding[] }`. There is no rule configuration beyond disabling, and no plugin loading; adding a rule is a code change with tests (see CONTRIBUTING).

Findings point at the most specific node: the `uses:` value for pinning, the `run:` scalar for injection, the job key for job-level problems. That is what makes annotations land on the line a reviewer has to change.

`script-injection` extracts each `${{ … }}` from `run:` (and from `script:` of `actions/github-script`) normalises it (lower case, no whitespace, `['x']` → `.x`, `[0]` → `.*`, since GitHub accepts all of these), and matches it against `UNTRUSTED_CONTEXT`, a list of contexts an outside contributor can set: issue, PR and discussion titles and bodies, comment and review bodies, branch names, commit messages and author/committer fields, release text and page names. `toJSON(github.event…)` of an event object is flagged too. Each finding points at the expression's own line inside a multi-line script. The fix it suggests is the standard one: move the value into `env:` and reference `"$VAR"`, which the shell treats as data.

## Suppression

`lintSource` drops a finding when its own line ends with `# wfguard-ignore: <id>[, <id>]`, or when the line directly above is a comment-only line with that marker. A trailing comment never reaches the next line, and because injection findings point at each expression, one marker does not cover a whole script.

## Output

- **Text**: one line per finding, `file:line:col severity message rule`, with a pluralised summary. Colour only when writing to a TTY.
- **JSON**: findings and parse errors as-is, for scripts.
- **SARIF 2.1.0**: one `reportingDescriptor` per rule with `help` text and a `security-severity` (8.0 / 5.0 / 2.0 for error / warning / note), one `result` per finding with a physical location. Files that do not parse are reported as `toolExecutionNotifications` with `executionSuccessful: false`, so code scanning does not show them as clean.

## Pinning

`pinSource(source, resolve)` builds the same `Workflow` model and takes the `uses:` of jobs and steps (not, say, an action input that happens to be called `uses`). It skips local actions, Docker references and existing SHAs, and resolves each unique `repo@ref` once; a step shared through an anchor is pinned once. Edits are applied by source offset from the end of the file backwards, so quoting and indentation are untouched. The original ref goes into a `# ref` comment: an existing version comment is replaced, any other comment is kept after it, and inside flow collections no comment is added, because it would swallow the rest of the line. The output is parsed again before it is returned; if it would not parse, the file is left unchanged and the problem is reported. Failures are collected, not thrown: one unknown action does not stop the others from being pinned, and the CLI exits 1 so CI notices.

`githubResolver` calls `GET /repos/{repo}/commits/{ref}` with `accept: application/vnd.github.sha`, which returns the bare SHA for a tag, branch or SHA prefix. Requests time out after 10 s and are cached per run.

## The action

`dist/action.js` is an esbuild bundle of `src/action.ts` and its dependencies (ESM, with a `createRequire` banner because `yaml` ships CommonJS). It reads inputs from `INPUT_*` environment variables directly rather than depending on `@actions/core`, writes workflow commands to stdout (escaping `%`, CR and LF in messages, and also `:` and `,` in properties), appends a Markdown table to `GITHUB_STEP_SUMMARY` (newlines and `|` in cells neutralised), and sets `findings` in `GITHUB_OUTPUT`. The human-readable report quotes workflow content, such as a job name, so it is printed between `::stop-commands::<random>` and `::<random>::`: a workflow under review cannot inject `::stop-commands::` of its own and hide the annotations that follow. `tests/action.test.ts` runs the action against such a workflow.

## Failure modes

| Situation                                 | Behaviour                                                     |
| ----------------------------------------- | ------------------------------------------------------------- |
| Invalid YAML                              | Reported as an error for that file (and in SARIF); run fails  |
| Path does not exist, output not writable  | Exit 2 with the message, for lint and `pin`                   |
| Unknown rule in `--disable`               | Exit 2, so a typo cannot silently disable nothing             |
| Invalid `fail-on` in the action           | Error annotation, exit 2                                      |
| Subdirectories of the workflows directory | Not read, as GitHub does not read them                        |
| GitHub API unavailable during `pin`       | Each reference reported as unresolved, left unchanged, exit 1 |
| Pinned output would not parse             | File left unchanged, reported, exit 1                         |
