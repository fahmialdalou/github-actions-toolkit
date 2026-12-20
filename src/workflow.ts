import {
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  parseDocument,
  visit,
  type Document,
  type Node,
  type YAMLMap,
} from 'yaml';

export type Severity = 'error' | 'warning' | 'note';

export type Finding = {
  ruleId: string;
  severity: Severity;
  message: string;
  file: string;
  line: number;
  column: number;
};

export type Location = { line: number; column: number };

export type Step = {
  index: number;
  uses: string | null;
  run: string | null;
  with: Record<string, string>;
  node: YAMLMap;
};

export type Job = {
  id: string;
  /** The `id:` key, which is where a finding about the whole job points. */
  key: unknown;
  node: YAMLMap;
  uses: string | null;
  steps: Step[];
};

/** A parsed workflow with helpers that resolve YAML nodes to source positions. */
export class Workflow {
  readonly triggers: Set<string>;
  readonly jobs: Job[];

  private constructor(
    readonly file: string,
    readonly source: string,
    readonly root: YAMLMap,
    private readonly lines: LineCounter,
  ) {
    this.triggers = readTriggers(root.get('on', true));
    this.jobs = readJobs(root.get('jobs', true));
  }

  static parse(file: string, source: string): Workflow | { error: string } {
    const lines = new LineCounter();
    const document = parseDocument(source, { lineCounter: lines, uniqueKeys: false });
    if (document.errors.length > 0) return { error: document.errors[0]?.message ?? 'Invalid YAML' };
    if (!isMap(document.contents)) return { error: 'A workflow must be a YAML mapping' };
    expandAliases(document);
    return new Workflow(file, source, document.contents, lines);
  }

  locate(node: unknown): Location {
    const range = (node as Node | null | undefined)?.range;
    if (!range) return { line: 1, column: 1 };
    const position = this.lines.linePos(range[0]);
    return { line: position.line, column: position.col };
  }

  /**
   * Location of `needle` inside a scalar's source text, so a finding in a multi-line script points
   * at the offending line. Falls back to the scalar itself when the text is escaped differently.
   */
  locateText(node: unknown, needle: string, occurrence = 0): Location {
    const range = (node as Node | null | undefined)?.range;
    if (!range) return this.locate(node);
    let index = range[0] - 1;
    for (let seen = 0; seen <= occurrence; seen++) {
      index = this.source.indexOf(needle, index + 1);
      if (index === -1 || index >= range[1]) return this.locate(node);
    }
    const position = this.lines.linePos(index);
    return { line: position.line, column: position.col };
  }

  /** Location of the value under `key` in `map`, falling back to the map itself. */
  locateKey(map: YAMLMap, key: string): Location {
    return this.locate(map.get(key, true) ?? map);
  }

  finding(ruleId: string, severity: Severity, message: string, at: Location): Finding {
    return { ruleId, severity, message, file: this.file, ...at };
  }
}

export const text = (node: unknown): string | null => {
  if (!isScalar(node)) return null;
  const { value } = node;
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : null;
};

/**
 * GitHub Actions accepts anchors, aliases and merge keys. Replace each alias with the node it
 * refers to and apply `<<` merges, so rules see what GitHub runs. Findings inside an aliased block
 * point at the anchor, which is where the fix goes.
 */
function expandAliases(document: Document): void {
  visit(document, {
    Alias(_key, alias) {
      return alias.resolve(document);
    },
  });
  visit(document, {
    Map(_key, map) {
      const merges = map.items.filter((pair) => isScalar(pair.key) && pair.key.value === '<<');
      if (merges.length === 0) return;
      map.items = map.items.filter((pair) => !merges.includes(pair));
      for (const merge of merges) {
        const sources = isSeq(merge.value) ? merge.value.items : [merge.value];
        for (const source of sources) {
          if (!isMap(source)) continue;
          for (const pair of source.items) {
            const key = text(pair.key);
            if (key !== null && !map.has(key)) map.items.push(pair);
          }
        }
      }
    },
  });
}

function readTriggers(node: unknown): Set<string> {
  if (isScalar(node)) return new Set([String(node.value)]);
  if (isSeq(node))
    return new Set(node.items.map((item) => text(item)).filter((value): value is string => value !== null));
  if (isMap(node))
    return new Set(node.items.map((pair) => text(pair.key)).filter((value): value is string => value !== null));
  return new Set();
}

function readJobs(node: unknown): Job[] {
  if (!isMap(node)) return [];
  return node.items.flatMap((pair) => {
    const id = text(pair.key);
    if (!id || !isMap(pair.value)) return [];
    const job = pair.value;
    const steps = job.get('steps', true);
    return [
      {
        id,
        key: pair.key,
        node: job,
        uses: text(job.get('uses', true)),
        steps: isSeq(steps)
          ? steps.items.flatMap((step, index) => {
              if (!isMap(step)) return [];
              const withNode = step.get('with', true);
              const inputs: Record<string, string> = {};
              if (isMap(withNode)) {
                for (const input of withNode.items) {
                  const key = text(input.key);
                  const value = text(input.value);
                  if (key && value !== null) inputs[key] = value;
                }
              }
              return [
                {
                  index,
                  uses: text(step.get('uses', true)),
                  run: text(step.get('run', true)),
                  with: inputs,
                  node: step,
                },
              ];
            })
          : [],
      },
    ];
  });
}
