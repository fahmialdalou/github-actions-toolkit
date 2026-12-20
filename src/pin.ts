import { isScalar, parseDocument, visit, type Scalar } from 'yaml';

export type PinChange = { from: string; to: string; line: number };
export type PinFailure = { reference: string; line: number; reason: string };
export type Resolver = (repository: string, ref: string) => Promise<string>;

const PINNABLE = /^([\w.-]+)\/([\w.-]+)(\/[^@]*)?@(.+)$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

/** Resolves a tag or branch to a commit SHA with the GitHub REST API. */
export function githubResolver(
  options: { token?: string | undefined; fetch?: typeof fetch; apiUrl?: string } = {},
): Resolver {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const api = options.apiUrl ?? 'https://api.github.com';
  const cache = new Map<string, Promise<string>>();
  return (repository, ref) => {
    const key = `${repository}@${ref}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = (async () => {
        const response = await fetchImpl(`${api}/repos/${repository}/commits/${encodeURIComponent(ref)}`, {
          headers: {
            accept: 'application/vnd.github.sha',
            'user-agent': 'wfguard',
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          },
          signal: AbortSignal.timeout(10_000),
        });
        const body = (await response.text()).trim();
        if (!response.ok || !FULL_SHA.test(body)) {
          throw new Error(`Could not resolve ${key}: HTTP ${String(response.status)}`);
        }
        return body;
      })();
      cache.set(key, pending);
    }
    return pending;
  };
}

/**
 * Rewrites `uses: owner/repo@tag` to `uses: owner/repo@<sha> # tag`. Edits the original text by offset,
 * so comments, quoting and formatting elsewhere in the file are untouched.
 */
export async function pinSource(
  source: string,
  resolve: Resolver,
): Promise<{ source: string; changes: PinChange[]; failures: PinFailure[] }> {
  const document = parseDocument(source);
  const targets: Scalar[] = [];
  visit(document, {
    Pair(_key, pair) {
      if (
        isScalar(pair.key) &&
        pair.key.value === 'uses' &&
        isScalar(pair.value) &&
        typeof pair.value.value === 'string'
      ) {
        targets.push(pair.value);
      }
    },
  });

  const edits: Array<{ start: number; end: number; replacement: string; change: PinChange }> = [];
  const failures: PinFailure[] = [];
  for (const node of targets) {
    const value = node.value as string;
    const match = PINNABLE.exec(value);
    if (!match || FULL_SHA.test(match[4] ?? '') || !node.range) continue;
    const [, owner, repo, subpath = '', ref = ''] = match;
    let sha: string;
    try {
      sha = await resolve(`${owner ?? ''}/${repo ?? ''}`, ref);
    } catch (error) {
      failures.push({
        reference: value,
        line: source.slice(0, node.range[0]).split('\n').length,
        reason: (error as Error).message,
      });
      continue;
    }
    const pinned = `${owner ?? ''}/${repo ?? ''}${subpath}@${sha}`;
    const [start, valueEnd] = node.range;
    const lineEnd = source.indexOf('\n', valueEnd) === -1 ? source.length : source.indexOf('\n', valueEnd);
    const hasComment = /#/.test(source.slice(valueEnd, lineEnd));
    const quote = source[start] === '"' || source[start] === "'" ? source[start] : '';
    edits.push({
      start,
      end: valueEnd,
      replacement: `${quote}${pinned}${quote}${hasComment ? '' : ` # ${ref}`}`,
      change: { from: value, to: pinned, line: source.slice(0, start).split('\n').length },
    });
  }

  let output = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  return { source: output, changes: edits.map((edit) => edit.change), failures };
}
