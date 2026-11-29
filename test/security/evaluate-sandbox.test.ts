/**
 * @file evaluate-sandbox.test.ts
 * @description The evaluate sandbox after the move to `math.compileExpr` (#126).
 *
 * Three properties:
 * 1. A function that the engine scope binds to asynchronous code never runs
 *    and never returns a Promise. `transpose` uses the synchronous instance
 *    function. The other asynchronous functions are rejected before compile.
 * 2. `validateNode` reads every node of the tree, also the object of an
 *    accessor, the callee of a call and the values of an object literal.
 * 3. `simplify`, `derivative` and `chain` are rejected with the message of the
 *    sandbox ("Function 'x' is not allowed") and the ValidationError type.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { handleEvaluate, withErrorHandling } from '../../src/tool-handlers.js';
import { ValidationError } from '../../src/errors.js';

/** The `result` field of a successful evaluate response. */
async function resultOf(expression: string): Promise<unknown> {
  const r = await handleEvaluate({ expression });
  expect(r.isError).toBe(false);
  return JSON.parse((r.content[0] as { text: string }).text).result;
}

/** Records unhandled rejections while a test runs. */
const rejections: unknown[] = [];
const onRejection = (e: unknown): void => {
  rejections.push(e);
};
process.on('unhandledRejection', onRejection);
afterEach(async () => {
  await new Promise((r) => setTimeout(r, 50));
  const seen = rejections.splice(0);
  expect(seen, 'an unhandled rejection happened').toEqual([]);
});

describe('evaluate: functions bound to async code', () => {
  it('transpose returns the transposed matrix, not a Promise', async () => {
    expect(await resultOf('transpose([[1,2],[3,4]])')).toBe('[[1, 3], [2, 4]]');
  });

  it('a nested transpose is a matrix argument', async () => {
    expect(await resultOf('det(transpose([[1,2],[3,4]]))')).toBe('-2');
  });

  it.each([
    'outer([1,2],[3,4])',
    'matmul([[1,2],[3,4]],[[1,0],[0,1]])',
    'matvec([[1,2],[3,4]],[1,1])',
    'det(matmul([[1,2],[3,4]],[[1,0],[0,1]]))',
    'terminatePool()',
    'initializePool()',
    'matrixPower([[1,1],[0,1]],2)',
    '[matmul][1]([1],1,1,[1],1)',
  ])('rejects %s before it runs', async (expression) => {
    await expect(handleEvaluate({ expression })).rejects.toThrow(ValidationError);
  });

  it('the rejection names the function', async () => {
    await expect(handleEvaluate({ expression: 'outer([1,2],[3,4])' })).rejects.toThrow(
      "Function 'outer' is not allowed"
    );
  });

  it('never formats a Promise as the result', async () => {
    const spy = vi.fn();
    for (const e of ['transpose([[1]])', 'transpose([[1,2]])']) {
      const r = await handleEvaluate({ expression: e });
      spy((r.content[0] as { text: string }).text);
    }
    for (const [text] of spy.mock.calls) expect(text).not.toContain('Promise');
  });
});

describe('evaluate: validateNode reads the whole tree', () => {
  it.each([
    ['{a:createUnit}.a("zz")', /ObjectNode/],
    ['{a:parse}.a("x")', /ObjectNode/],
    ['{a:evaluate}.a("2+2")', /ObjectNode/],
    ['{b:(f(x)=x)}.b', /not allowed/],
    ['(a=1).b', /not allowed/],
    ['{a: 1 ? 2 : 3}.a', /ConditionalNode|ObjectNode/],
    ['{a:1}.a', /ObjectNode/],
    ['[createUnit][1]("zz")', /createUnit/],
    ['(createUnit)("zz")', /createUnit/],
    ['import({})', /import/],
    ['evaluate("1")', /evaluate/],
    ['f(x)=x', /not allowed/],
    ['a=1', /not allowed/],
  ])('rejects %s with a ValidationError', async (expression, message) => {
    const p = handleEvaluate({ expression });
    await expect(p).rejects.toThrow(ValidationError);
    await expect(p).rejects.toThrow(message);
  });

  it.each([
    ['[1].constructor', /constructor/],
    ['cos.__proto__', /__proto__/],
    ['[cos][1].constructor', /constructor/],
    ['[cos][1]["constructor"]', /constructor/],
    ['(cos).name', /name/],
  ])('blocks the property in %s', async (expression, message) => {
    await expect(handleEvaluate({ expression })).rejects.toThrow(message);
  });

  it('still reads an index into a matrix literal (control)', async () => {
    expect(await resultOf('[1,2,3][2]')).toBe('2');
  });

  it('still reads the scope (control)', async () => {
    const r = await handleEvaluate({ expression: 'x^2', scope: { x: 3 } });
    expect(JSON.parse((r.content[0] as { text: string }).text).result).toBe('9');
  });
});

describe('evaluate: property reads and method calls on values', () => {
  it.each([
    '[1,2].length',
    '[1,2].push(3)',
    '[3,1].sort()',
    '[1,2].join(",")',
    '[[1],[2]].flat()',
    '[1].concat([2])',
    '[1,2].fill(0)',
    '[1,2].reverse()',
    'x.length',
    '[1,2]["length"]',
    '[1,2]["push"](3)',
    '[3,1]["sort"]()',
    'x["length"]',
    '[[1,2]][1]["length"]',
  ])('rejects %s with a ValidationError', async (expression) => {
    const p = handleEvaluate({ expression, scope: { x: 1 } });
    await expect(p).rejects.toThrow(ValidationError);
    await expect(p).rejects.toThrow(/Property access .* is not allowed/);
  });
});

describe('evaluate: a Promise anywhere in the evaluation is rejected', () => {
  it.each([
    'parallelStatDistance([1,2],[3])',
    '[parallelStatDistance([1,2],[3])]',
    '[[1, parallelStatDistance([1,2],[3])]]',
    'size(parallelStatDistance([1,2],[3]))',
    'parallelConv([1,2],[1])',
    'fftGpuDispatch([1,2,3,4])',
  ])('rejects %s and leaves no unhandled rejection', async (expression) => {
    const p = handleEvaluate({ expression });
    await expect(p).rejects.toThrow(ValidationError);
    await expect(p).rejects.toThrow(/asynchronous functions are not allowed/);
  });

  it('transpose of a vector returns the vector (as master did)', async () => {
    expect(String(await resultOf('transpose([1,2,3])'))).toMatch(/\[1, 2, 3\]/);
  });

  it('a numeric scope value that shares a function name is the value', async () => {
    const r = await handleEvaluate({ expression: 'gamma * 3', scope: { gamma: 2 } });
    expect(JSON.parse((r.content[0] as { text: string }).text).result).toBe('6');
  });

  it('a function passed as a value still works (control)', async () => {
    expect(String(await resultOf('map([1,4],sqrt)'))).toMatch(/1, 2/);
  });
});

describe('evaluate: simplify, derivative and chain', () => {
  it.each(['simplify', 'derivative', 'chain'])(
    '%s gives the sandbox message and the ValidationError type',
    async (fn) => {
      const expression = fn === 'chain' ? 'chain(3)' : `${fn}("x^2", "x")`;
      await expect(handleEvaluate({ expression })).rejects.toThrow(
        new ValidationError(`Function '${fn}' is not allowed`)
      );
      const r = await withErrorHandling(handleEvaluate, { expression });
      expect(r.isError).toBe(true);
      const body = JSON.parse((r.content[0] as { text: string }).text);
      expect(body.errorType).toBe('ValidationError');
      expect(body.error).toBe(`Function '${fn}' is not allowed`);
      expect(body.error).not.toContain('unsafe');
    }
  );
});
