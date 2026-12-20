import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../src/run.js';

const fixtures = fileURLToPath(new URL('fixtures/', import.meta.url));

async function cli(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(args, { out: (text) => out.push(text), err: (text) => err.push(text), color: false, env: {} });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

describe('wfguard CLI', () => {
  it('exits 1 and prints file:line:column for findings', async () => {
    const result = await cli([path.join(fixtures, 'insecure.yml')]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/insecure\.yml:13:\d+ {2}error {4}Job "build" interpolates/);
    expect(result.out).toContain('1 file, 7 errors, 4 warnings, 1 note');
  });

  it('exits 0 for a clean file', async () => {
    expect((await cli([path.join(fixtures, 'secure.yml')])).code).toBe(0);
  });

  it('respects --fail-on', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wfguard-'));
    const file = path.join(dir, 'notes.yml');
    await writeFile(file, 'on: push\npermissions: {}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps: []\n');
    expect((await cli([file])).code).toBe(0);
    expect((await cli([file, '--fail-on', 'note'])).code).toBe(1);
  });

  it('writes valid SARIF with rule metadata and relative paths', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wfguard-'));
    const output = path.join(dir, 'report.sarif');
    await cli([path.join(fixtures, 'insecure.yml'), '--format', 'sarif', '--output', output]);
    const sarif = JSON.parse(await readFile(output, 'utf8')) as {
      version: string;
      runs: Array<{
        tool: { driver: { rules: Array<{ id: string }> } };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{ physicalLocation: { region: { startLine: number } } }>;
        }>;
      }>;
    };
    expect(sarif.version).toBe('2.1.0');
    const [runResult] = sarif.runs;
    expect(runResult?.tool.driver.rules.map((rule) => rule.id)).toContain('script-injection');
    expect(runResult?.results.find((entry) => entry.ruleId === 'secrets-inherit')).toMatchObject({
      level: 'warning',
      locations: [{ physicalLocation: { region: { startLine: 21 } } }],
    });
  });

  it('rejects unknown options and rules with exit code 2', async () => {
    expect((await cli(['--format', 'xml'])).code).toBe(2);
    expect((await cli(['--disable', 'no-such-rule'])).code).toBe(2);
    expect((await cli(['--nope'])).code).toBe(2);
  });

  it('lists the rules', async () => {
    const result = await cli(['rules']);
    expect(result.out.split('\n')).toHaveLength(9);
  });

  it('exits 2 for paths and outputs it cannot use', async () => {
    expect((await cli(['pin', '/does/not/exist'])).code).toBe(2);
    expect((await cli(['/does/not/exist'])).code).toBe(2);
    expect((await cli([path.join(fixtures, 'secure.yml'), '--output', '/does/not/exist/x.txt'])).code).toBe(2);
  });

  it('reports parse errors in SARIF and only reads the top level of a directory', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wfguard-'));
    await writeFile(path.join(dir, 'bad.yml'), 'on: [push\njobs:');
    await writeFile(path.join(await mkdtemp(path.join(dir, 'templates-')), 'list.yml'), '- a\n- b\n');
    const result = await cli([dir, '--format', 'sarif']);
    const sarif = JSON.parse(result.out);
    expect(result.code).toBe(1);
    expect(sarif.runs[0].invocations[0].executionSuccessful).toBe(false);
    expect(sarif.runs[0].invocations[0].toolExecutionNotifications).toHaveLength(1);
    expect(
      sarif.runs[0].invocations[0].toolExecutionNotifications[0].locations[0].physicalLocation.artifactLocation.uri,
    ).toMatch(/bad\.yml$/);
    expect(sarif.runs[0].tool.driver.rules[0].properties['security-severity']).toBe('8.0');
  });
});
