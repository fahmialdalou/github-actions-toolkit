import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lintSource } from '../src/lint.js';
import { normalize, UNTRUSTED_CONTEXT } from '../src/rules/index.js';

const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const ids = (source: string) =>
  lintSource('workflow.yml', source).findings.map((finding) => `${finding.ruleId}@${String(finding.line)}`);

describe('rules on a workflow with every problem', () => {
  const findings = lintSource('insecure.yml', fixture('insecure.yml')).findings;
  const byRule = (rule: string) => findings.filter((finding) => finding.ruleId === rule);

  it('reports each problem at its line', () => {
    expect(byRule('unpinned-action').map((finding) => finding.line)).toEqual([10, 18, 20]);
    expect(byRule('excessive-permissions').map((finding) => finding.line)).toEqual([8]);
    expect(byRule('dangerous-checkout').map((finding) => finding.line)).toEqual([10]);
    expect(byRule('script-injection').map((finding) => finding.line)).toEqual([13, 17]);
    expect(byRule('self-hosted-on-pull-request').map((finding) => finding.line)).toEqual([7]);
    expect(byRule('secrets-inherit').map((finding) => finding.line)).toEqual([21]);
    expect(byRule('checkout-persist-credentials')).toHaveLength(1);
    expect(byRule('missing-permissions').map((finding) => finding.message)).toEqual([
      'Job "release" runs with the default token permissions; declare them at the workflow or job level',
    ]);
    expect(byRule('missing-timeout').map((finding) => finding.message)).toEqual(['Job "build" has no timeout-minutes']);
  });

  it('names the untrusted expression in the message', () => {
    expect(byRule('script-injection')[0]?.message).toContain('${{ github.event.pull_request.title }}');
  });
});

describe('a hardened workflow', () => {
  it('has no findings', () => {
    expect(lintSource('secure.yml', fixture('secure.yml')).findings).toEqual([]);
  });
});

describe('script-injection', () => {
  it.each([
    'github.event.issue.title',
    'github.event.pull_request.body',
    'github.head_ref',
    'github.event.pull_request.head.ref',
    'github.event.commits[0].message',
    "github.event['pull_request']['title']",
    'github.event.Pull_Request.Title',
    'github.event.workflow_run.pull_requests[0].head.ref',
    'github.event.discussion_comment.body',
    'github.event.head_commit.committer.name',
    'github.event.workflow_run.head_repository.description',
    'github.event.head_commit.author.email',
    'github.event.workflow_run.head_branch',
    'github.event.review_comment.body',
  ])('flags %s', (expression) => {
    expect(UNTRUSTED_CONTEXT.test(normalize(expression))).toBe(true);
  });

  it.each([
    'github.sha',
    'github.event.pull_request.number',
    'github.repository',
    'secrets.TOKEN',
    'github.event.pull_request.head.sha',
    'github.event.inputs.name',
    'inputs.title',
  ])('allows %s', (expression) => {
    expect(UNTRUSTED_CONTEXT.test(normalize(expression))).toBe(false);
  });

  it('ignores untrusted values passed through env, and run blocks without expressions', () => {
    const source = `on: push
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - env:
          BODY: \${{ github.event.issue.body }}
        run: echo "$BODY"`;
    expect(ids(source)).toEqual([]);
  });
});

describe('permissions', () => {
  it('accepts permissions declared per job', () => {
    const source = `on: push
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read
    steps: []
  b:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps: []`;
    expect(ids(source)).toEqual(['missing-permissions@9']);
  });
});

describe('dangerous-checkout', () => {
  it('only applies to privileged triggers', () => {
    const checkout = (trigger: string) => `on: ${trigger}
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683
        with:
          persist-credentials: false
          ref: \${{ github.event.pull_request.head.sha }}`;
    expect(ids(checkout('pull_request'))).toEqual([]);
    expect(ids(checkout('pull_request_target'))).toEqual(['dangerous-checkout@8']);
  });
});

describe('suppression and configuration', () => {
  const source = `on: push
permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    steps:
      # wfguard-ignore: unpinned-action
      - uses: actions/checkout@v4
        with:
          persist-credentials: false`;

  it('honours wfguard-ignore on the line above', () => {
    expect(ids(source)).toEqual(['missing-timeout@4']);
  });

  it('can disable rules', () => {
    expect(lintSource('w.yml', source, { disable: ['missing-timeout'] }).findings).toEqual([]);
  });

  it('reports invalid YAML as an error instead of crashing', () => {
    expect(lintSource('w.yml', 'on: [push\njobs:').errors).toHaveLength(1);
  });
});

const HEADER = `permissions: {}
jobs:
  a:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:`;

describe('review regressions', () => {
  it('points each injection at its own line in a multi-line script', () => {
    const source = `on: issues
${HEADER}
      - run: |
          echo ok
          echo "\${{ github.event.issue.title }}"
          echo "\${{ github.event.issue.title }}"
          echo "\${{ toJSON(github.event.issue) }}"`;
    expect(ids(source)).toEqual(['script-injection@10', 'script-injection@11', 'script-injection@12']);
  });

  it('suppresses only the annotated line, not the next one', () => {
    const source = `on: push
${HEADER}
      - uses: a/b@v1 # wfguard-ignore: unpinned-action
      - uses: c/d@v2`;
    expect(ids(source)).toEqual(['unpinned-action@9']);
  });

  it('does not let one suppression cover a whole script', () => {
    const source = `on: issues
${HEADER}
      # wfguard-ignore: script-injection
      - run: echo "\${{ github.event.issue.title }}"
      - run: |
          echo "\${{ github.event.issue.body }}"`;
    expect(ids(source)).toEqual(['script-injection@11']);
  });

  it('sees jobs and steps behind YAML anchors and merge keys', () => {
    const source = `on: pull_request_target
permissions: {}
x-defaults: &defaults
  runs-on: ubuntu-latest
  timeout-minutes: 5
x-steps: &steps
  - uses: actions/checkout@v4
    with:
      persist-credentials: false
      ref: \${{ github.event.pull_request.head.sha }}
  - run: echo "\${{ github.event.pull_request.title }}"
jobs:
  a:
    <<: *defaults
    steps: *steps`;
    expect(ids(source).sort()).toEqual(['dangerous-checkout@7', 'script-injection@11', 'unpinned-action@7'].sort());
  });

  it('flags issue_comment checkouts, merge commits and mixed-case checkout', () => {
    const source = (trigger: string, ref: string) => `on: ${trigger}
${HEADER}
      - uses: Actions/Checkout@11bd71901bbe5b1630ceea73d27597364c9af683
        with:
          persist-credentials: \${{ false }}
          ref: ${ref}`;
    expect(ids(source('issue_comment', 'refs/pull/${{ github.event.issue.number }}/head'))).toEqual([
      'dangerous-checkout@8',
    ]);
    expect(ids(source('pull_request_target', '${{ github.event.pull_request.merge_commit_sha }}'))).toEqual([
      'dangerous-checkout@8',
    ]);
    const reusable = lintSource('w.yml', source('workflow_call', '${{ github.event.pull_request.head.sha }}'));
    expect(reusable.findings.map((finding) => `${finding.ruleId}:${finding.severity}`)).toEqual([
      'dangerous-checkout:warning',
    ]);
  });

  it('flags self-hosted labels inside a runner group', () => {
    const source = `on: pull_request
permissions: {}
jobs:
  a:
    runs-on: { group: prod, labels: [self-hosted] }
    timeout-minutes: 5
    steps: []`;
    expect(ids(source)).toEqual(['self-hosted-on-pull-request@5']);
  });
});
