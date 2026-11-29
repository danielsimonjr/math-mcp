/**
 * @file evaluate-doc-examples.test.ts
 * @description Every documented evaluate example gives its documented result.
 *
 * The test reads the examples from the documents, not from a copy:
 * - `README.md` and `docs/USER_GUIDE.md`: lines `evaluate("expr", {scope})  // result`.
 * - `src/register-tools.ts`: the `Example:` list of the evaluate description.
 * - `plugin/skills/math/SKILL.md`: the `Ex:` list of the evaluate table row.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { handleEvaluate } from '../../src/tool-handlers.js';

const ROOT = resolve(__dirname, '../..');
const read = (file: string): string => readFileSync(resolve(ROOT, file), 'utf8');

/** One documented example: the expression, the scope and the expected result (if stated). */
interface Example {
  source: string;
  expression: string;
  scope?: Record<string, number>;
  expected?: string;
}

/** Parses `{x: 5, y: 10}` into a scope object. */
function parseScope(text: string): Record<string, number> {
  return JSON.parse(text.replace(/(\w+)\s*:/g, '"$1":'));
}

/** Removes spaces and quotes, so `[[1,3],[2,4]]` equals `[[1, 3], [2, 4]]`. */
const norm = (s: string): string => s.replace(/["'\s]/g, '');

/**
 * Compares a result with a documented value. A number agrees to 1e-12
 * (relative). `0.7071...` is a prefix. A unit or a note after a number
 * (`2000 J`, `1.618... (golden ratio)`) is prose and is not compared.
 */
function agrees(result: string, documented: string): boolean {
  const num = /^(-?\d+(?:\.\d+)?)(\.\.\.)?(?:\s.*)?$/.exec(documented);
  if (num && Number.isFinite(Number(result))) {
    if (num[2]) return result.startsWith(num[1]);
    const want = Number(num[1]);
    return Math.abs(Number(result) - want) <= 1e-12 * Math.max(1, Math.abs(want));
  }
  return norm(result) === norm(documented);
}

function annotatedExamples(file: string): Example[] {
  const out: Example[] = [];
  const re = /^evaluate\("([^"]+)"(?:,\s*(\{[^}]*\}))?\)\s*\/\/\s*(.+)$/;
  read(file)
    .split(/\r?\n/)
    .forEach((line, i) => {
      const m = re.exec(line.trim());
      if (m) {
        out.push({
          source: `${file}:${i + 1}`,
          expression: m[1],
          scope: m[2] ? parseScope(m[2]) : undefined,
          expected: m[3].trim(),
        });
      }
    });
  return out;
}

function registerToolsExamples(): Example[] {
  const text = read('src/register-tools.ts');
  const m = /Evaluate a mathematical expression\.[^"]*Example: ([^"]+)"/.exec(text);
  if (!m) throw new Error('the evaluate description has no Example list');
  return [...m[1].matchAll(/'([^']+)'/g)].map((x) => ({
    source: 'src/register-tools.ts',
    expression: x[1],
  }));
}

function skillExamples(): Example[] {
  const row = read('plugin/skills/math/SKILL.md')
    .split(/\r?\n/)
    .find((l) => l.startsWith('| `evaluate`'));
  if (!row) throw new Error('SKILL.md has no evaluate row');
  const ex = /Ex: (.*?)\. `scope`/.exec(row);
  if (!ex) throw new Error('the SKILL.md evaluate row has no Ex: list');
  return [...ex[1].matchAll(/`([^`]+)`/g)].map((x) => ({
    source: 'plugin/skills/math/SKILL.md',
    expression: x[1],
  }));
}

const EXAMPLES: Example[] = [
  ...annotatedExamples('README.md'),
  ...annotatedExamples('docs/USER_GUIDE.md'),
  ...registerToolsExamples(),
  ...skillExamples(),
];

describe('documented evaluate examples', () => {
  it('finds the examples in every document', () => {
    for (const src of ['README.md', 'docs/USER_GUIDE.md', 'src/register-tools.ts', 'SKILL.md']) {
      expect(
        EXAMPLES.some((e) => e.source.includes(src)),
        src
      ).toBe(true);
    }
  });

  it.each(EXAMPLES.map((e) => [`${e.source} ${e.expression}`, e] as const))(
    '%s',
    async (_name, e) => {
      const r = await handleEvaluate({ expression: e.expression, scope: e.scope });
      expect(r.isError).toBe(false);
      const result = String(JSON.parse((r.content[0] as { text: string }).text).result);
      if (e.expected !== undefined) {
        expect(agrees(result, e.expected), `${result} vs ${e.expected}`).toBe(true);
      }
    }
  );
});
