import { parseDocument } from 'yaml';
import { describe, expect, it, vi } from 'vitest';
import { githubResolver, pinSource } from '../src/pin.js';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

describe('pinSource', () => {
  it('pins tags and branches, keeps comments, quotes, local actions and existing pins', async () => {
    const source = `jobs:
  a:
    steps:
      - uses: actions/checkout@v4
      - uses: "actions/setup-node@v4" # keep me
      - uses: github/codeql-action/upload-sarif@v3
      - uses: ./local
      - uses: actions/cache@${OTHER} # v4
  b:
    uses: acme/flows/.github/workflows/ci.yml@main
`;
    const resolve = vi.fn((repository: string, ref: string) =>
      Promise.resolve(`${repository}@${ref}` === 'actions/checkout@v4' ? SHA : OTHER),
    );
    const { source: pinned, changes } = await pinSource(source, resolve);

    expect(pinned).toContain(`- uses: actions/checkout@${SHA} # v4\n`);
    expect(pinned).toContain(`- uses: "actions/setup-node@${OTHER}" # v4 keep me`);
    expect(pinned).toContain(`- uses: github/codeql-action/upload-sarif@${OTHER} # v3`);
    expect(pinned).toContain('- uses: ./local');
    expect(pinned).toContain(`uses: acme/flows/.github/workflows/ci.yml@${OTHER} # main`);
    expect(changes.map((change) => change.line)).toEqual([4, 5, 6, 10]);
    expect(resolve).toHaveBeenCalledWith('github/codeql-action', 'v3');
  });

  it('changes nothing when everything is pinned', async () => {
    const source = `steps:\n  - uses: actions/checkout@${SHA}\n`;
    expect(await pinSource(source, () => Promise.reject(new Error('should not be called')))).toEqual({
      source,
      changes: [],
      failures: [],
    });
  });
});

describe('githubResolver', () => {
  it('asks the commits API for a SHA, sends the token, and caches', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(SHA, { status: 200 })));
    const resolve = githubResolver({ token: 't0ken', fetch: fetchImpl as unknown as typeof fetch });
    expect(await resolve('actions/checkout', 'v4')).toBe(SHA);
    await resolve('actions/checkout', 'v4');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/actions/checkout/commits/v4');
    expect(init.headers).toMatchObject({ authorization: 'Bearer t0ken', accept: 'application/vnd.github.sha' });
  });

  it('fails clearly for an unknown ref instead of writing garbage', async () => {
    const fetchImpl = () => Promise.resolve(new Response('{"message":"No commit found"}', { status: 422 }));
    const resolve = githubResolver({ fetch: fetchImpl as unknown as typeof fetch });
    await expect(resolve('actions/checkout', 'v999')).rejects.toThrow(
      'Could not resolve actions/checkout@v999: HTTP 422',
    );
  });
});

describe('pinSource edge cases', () => {
  const resolve = () => Promise.resolve(SHA);

  it('keeps flow-style YAML valid', async () => {
    const source = `jobs:\n  a:\n    steps: [{uses: actions/checkout@v4, with: {persist-credentials: false}}]\n`;
    const result = await pinSource(source, resolve);
    expect(result.source).toBe(
      `jobs:\n  a:\n    steps: [{uses: actions/checkout@${SHA}, with: {persist-credentials: false}}]\n`,
    );
    expect(parseDocument(result.source).errors).toEqual([]);
  });

  it('replaces a stale version comment and keeps other comments', async () => {
    const source = `jobs:\n  a:\n    steps:\n      - uses: actions/upload-artifact@v4 # v3\n      - uses: actions/setup-node@v4 # TODO pin\n`;
    const { source: pinned } = await pinSource(source, resolve);
    expect(pinned).toContain(`actions/upload-artifact@${SHA} # v4\n`);
    expect(pinned).toContain(`actions/setup-node@${SHA} # v4 TODO pin\n`);
  });

  it('only rewrites uses of jobs and steps', async () => {
    const source = `jobs:\n  a:\n    steps:\n      - uses: ./local\n        with:\n          uses: some/thing@v1\n`;
    expect((await pinSource(source, resolve)).changes).toEqual([]);
  });

  it('pins an aliased step once', async () => {
    const source = `x: &step\n  uses: actions/checkout@v4\njobs:\n  a:\n    steps: [*step]\n  b:\n    steps:\n      - *step\n`;
    const result = await pinSource(source, resolve);
    expect(result.changes).toHaveLength(1);
    expect(parseDocument(result.source).errors).toEqual([]);
  });
});
