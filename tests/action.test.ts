import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ACTION = path.resolve(import.meta.dirname, '../src/action.ts');

function runAction(files: Record<string, string>, inputs: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wfguard-action-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  const summary = path.join(dir, 'summary.md');
  const output = path.join(dir, 'output.txt');
  writeFileSync(summary, '');
  writeFileSync(output, '');
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    GITHUB_STEP_SUMMARY: summary,
    GITHUB_OUTPUT: output,
    INPUT_PATHS: dir,
  };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  const result = spawnSync(process.execPath, ['--import', 'tsx', ACTION], { env, encoding: 'utf8' });
  return {
    status: result.status,
    stdout: result.stdout,
    summary: readFileSync(summary, 'utf8'),
    output: readFileSync(output, 'utf8'),
    dir,
  };
}

const INJECTED_JOB = `on: push
permissions: {}
jobs:
  "x\\n::stop-commands::pwned\\n":
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - uses: actions/checkout@v4
        with:
          persist-credentials: false
`;

describe('GitHub Action', () => {
  it('annotates findings, writes the summary and output, and fails', () => {
    const result = runAction({ 'ci.yml': INJECTED_JOB });
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/^::error file=.*ci\.yml,line=8,col=15,title=unpinned-action::/m);
    expect(result.output).toBe('findings=1\n');
    expect(result.summary).toContain('### wfguard: 1 finding in 1 file');
  });

  it('never lets workflow content become a workflow command', () => {
    const { stdout, summary } = runAction({ 'ci.yml': INJECTED_JOB });
    const lines = stdout.split('\n');
    const stop = lines.findIndex((line) => line.startsWith('::stop-commands::'));
    const token = lines[stop]?.slice('::stop-commands::'.length);
    const resume = lines.indexOf(`::${token ?? ''}::`);
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(resume).toBeGreaterThan(stop);
    const commandsOutsideReport = lines.filter(
      (line, index) => line.startsWith('::') && (index < stop || index > resume),
    );
    expect(commandsOutsideReport.every((line) => /^::(error|warning|notice)[ :]/.test(line))).toBe(true);
    expect(
      summary.split('\n').filter((line) => line.startsWith('| warning') || line.startsWith('| error')),
    ).toHaveLength(1);
  });

  it('rejects an unknown fail-on', () => {
    const result = runAction({ 'ci.yml': INJECTED_JOB }, { 'fail-on': 'bogus' });
    expect(result.status).toBe(2);
    expect(result.stdout).toContain('::error::Unknown fail-on "bogus"');
  });

  it('passes with fail-on never and writes SARIF', () => {
    const sarif = path.join(mkdtempSync(path.join(tmpdir(), 'wfguard-sarif-')), 'out.sarif');
    const result = runAction({ 'ci.yml': INJECTED_JOB }, { 'fail-on': 'never', sarif });
    expect(result.status).toBe(0);
    expect(JSON.parse(readFileSync(sarif, 'utf8')).runs[0].results).toHaveLength(1);
  });
});
