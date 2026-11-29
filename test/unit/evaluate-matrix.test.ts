/**
 * @file evaluate-matrix.test.ts
 * @description handleEvaluate computes matrix literals (#126).
 *
 * `node.compile()` of mathts-functions builds a wrong matrix from an ArrayNode
 * ("Data length 2 does not match dimensions 2x0"). The evaluate tool must use
 * the compiler that `math.evaluate` uses.
 */

import { describe, it, expect } from 'vitest';
import { handleEvaluate } from '../../src/tool-handlers.js';

/** Returns the `result` field of a successful tool response. */
async function resultOf(expression: string, scope?: object): Promise<unknown> {
  const r = await handleEvaluate({ expression, scope });
  expect(r.isError).toBe(false);
  const first = r.content[0] as { text: string };
  return JSON.parse(first.text).result;
}

describe('evaluate: matrix literals', () => {
  it('multiplies two 2x2 matrix literals', async () => {
    expect(await resultOf('[[1,2],[3,4]]*[[5,6],[7,8]]')).toBe('[[19, 22], [43, 50]]');
  });

  it('takes the determinant of a matrix literal', async () => {
    expect(await resultOf('det([[1,2],[3,4]])')).toBe('-2');
  });

  it('adds two vector literals and formats the matrix', async () => {
    expect(await resultOf('[1,2,3]+[4,5,6]')).toBe('[5, 7, 9]');
  });

  it('reads the scope inside a matrix literal', async () => {
    expect(await resultOf('[x, 2*x]', { x: 3 })).toBe('[3, 6]');
  });

  it('gives the same result on a second call (the compiled form is cached)', async () => {
    expect(await resultOf('det([[2,0],[0,3]])')).toBe('6');
    expect(await resultOf('det([[2,0],[0,3]])')).toBe('6');
  });

  it('still rejects an assignment (control)', async () => {
    await expect(handleEvaluate({ expression: 'a = [1,2]' })).rejects.toThrow(/not allowed/);
  });
});
