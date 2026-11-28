/**
 * The operation timeout stops a real, effectively endless engine call.
 *
 * No mock: `simplify` of a 40-term polynomial to the 6th power runs for more
 * than 120 s on the real MathTS engine (measured). The bound must stop it.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const TIMEOUT_MS = 200;
let h: typeof import('../../src/tool-handlers.js');

beforeAll(async () => {
  vi.stubEnv('OPERATION_TIMEOUT', String(TIMEOUT_MS));
  vi.resetModules();
  h = await import('../../src/tool-handlers.js');
});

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
});
