/**
 * @file evaluate-scan.test.ts
 * @description The scan of the engine scope runs when the module loads, not
 * inside the timeout of the first evaluate request.
 *
 * Before, the first evaluate call compiled each engine name (about 750
 * calls of `math.compileExpr`) inside `runWithTimeout`. An interrupted scan
 * was not kept, so at `OPERATION_TIMEOUT=200` each call timed out again.
 */

import { describe, it, expect, vi } from 'vitest';
import math from '../../src/math-engine.js';
import { handleEvaluate } from '../../src/tool-handlers.js';

describe('evaluate: engine scope scan', () => {
  it('the first request compiles its own expression only', async () => {
    const spy = vi.spyOn(math, 'compileExpr');
    try {
      const r = await handleEvaluate({ expression: '2 + 2 + 0 * 7919' });
      expect(r.isError).toBe(false);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      spy.mockRestore();
    }
  });
});
