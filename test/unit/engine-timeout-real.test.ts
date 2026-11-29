/**
 * The operation timeout stops a real, effectively endless engine call.
 *
 * No mock: `simplify` of a 40-term polynomial to the 6th power runs for more
 * than 90 s on the real MathTS engine, and its `derivative` for more than 60 s
 * (both measured). The bound must stop each one.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const TIMEOUT_MS = 200;
/**
 * A fresh import loads the MathTS engine cold: 4.7 to 8.1 s measured on a
 * 12-core machine at 62 % CPU from other work, close to the 10 s default hook
 * timeout. One full run failed with "Hook timed out in 10000ms" here.
 */
const ENGINE_IMPORT_TIMEOUT_MS = 60_000;

let h: typeof import('../../src/tool-handlers.js');

beforeAll(async () => {
  vi.stubEnv('OPERATION_TIMEOUT', String(TIMEOUT_MS));
  vi.resetModules();
  h = await import('../../src/tool-handlers.js');
}, ENGINE_IMPORT_TIMEOUT_MS);

afterAll(() => {
  vi.unstubAllEnvs();
});

describe('the timeout on the real engine', () => {
  it('simplify: an expansion that does not end in practice', async () => {
    const big = '(' + Array.from({ length: 40 }, (_, i) => `x^${i}`).join(' + ') + ')';
    const t = performance.now();
    let error: unknown;
    try {
      await h.handleSimplify({ expression: `${big}^6` });
    } catch (e) {
      error = e;
    }
    expect((error as Error | undefined)?.name).toBe('TimeoutError');
    expect(performance.now() - t).toBeLessThan(10000);
  }, 20000);

  // The derivative of the same expansion simplifies its result and runs for
  // more than 60 s on the real engine (measured), so only the bound ends it.
  it('derivative: a derivative whose simplification does not end in practice', async () => {
    const big = '(' + Array.from({ length: 40 }, (_, i) => `x^${i}`).join(' + ') + ')';
    const t = performance.now();
    let error: unknown;
    try {
      await h.handleDerivative({ expression: `${big}^6`, variable: 'x' });
    } catch (e) {
      error = e;
    }
    expect((error as Error | undefined)?.name).toBe('TimeoutError');
    expect(performance.now() - t).toBeLessThan(10000);
  }, 20000);
});
