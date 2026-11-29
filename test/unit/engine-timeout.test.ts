/**
 * The operation timeout bounds the synchronous engine call itself.
 *
 * The four handlers evaluate, simplify, derivative and unit_conversion call the
 * MathTS engine synchronously. A timer cannot fire while a synchronous call runs,
 * so the timeout must interrupt the call. Each case makes the engine call slow
 * and expects a TimeoutError response well before the call could finish.
 *
 * The bound is wall-clock time, so the fast calls of the control case must fit
 * inside it under full-suite CPU load. The first engine call of each kind is
 * cold (measured idle: simplify 21-31 ms, derivative 12-22 ms). A hot call takes
 * 3-8 ms. Under CPU load, one cold call took 654 ms. So beforeAll warms each
 * engine path once with no bound, and the bound is 250 ms: about 30 times a hot
 * call, and far below the 3000 ms spin.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';

const TIMEOUT_MS = 250;
/** A spin far longer than the timeout. Only an interrupt can end it early. */
const SPIN_MS = 3000;

function spin(): void {
  const end = performance.now() + SPIN_MS;
  while (performance.now() < end) {
    /* busy */
  }
}

vi.mock('../../src/math-engine.js', async (importOriginal) => {
  const real = ((await importOriginal()) as { default: any }).default;
  // Patch the instance in place: a prototype wrapper changes `this` inside the engine.
  const orig = { simplify: real.simplify, derivative: real.derivative, unit: real.unit };
  const slow = (fn: (...a: any[]) => any) =>
    (...args: any[]) => {
      if (JSON.stringify(args).includes('SLOW')) spin();
      return fn(...args);
    };
  real.simplify = slow(orig.simplify);
  real.derivative = slow(orig.derivative);
  real.unit = (...args: any[]) => {
    const u = orig.unit(...args);
    if (String(args[0]).includes('5 m')) {
      const to = u.to.bind(u);
      u.to = (target: string) => {
        if (target === 'cm') spin();
        return to(target);
      };
    }
    return u;
  };
  return { default: real };
});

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
  // Warm each engine path with no bound, so that the control case measures a hot call.
  const math = (await import('../../src/math-engine.js')).default as any;
  math.format(math.evaluate('sqrt(16) + 2^3'));
  math.simplify('x + x').toString();
  math.derivative('x^2', 'x').toString();
  math.unit('5 km').to('m').toString();
}, ENGINE_IMPORT_TIMEOUT_MS);

afterAll(() => {
  vi.unstubAllEnvs();
});

/**
 * Times one handler call. A handler runs its synchronous engine call before it
 * returns its Promise, so the clock must start before the call.
 */
async function timed(call: () => Promise<any>): Promise<{ ms: number; text: string; isError: boolean; error?: unknown }> {
  const t = performance.now();
  try {
    const r = await call();
    return { ms: performance.now() - t, text: r.content[0].text, isError: !!r.isError };
  } catch (error) {
    // executeHandler rethrows; withErrorHandling in register-tools.ts turns the error into a response.
    return { ms: performance.now() - t, text: '', isError: true, error };
  }
}

function expectTimeout(r: { ms: number; isError: boolean; error?: unknown }): void {
  expect(r.isError).toBe(true);
  expect((r.error as Error | undefined)?.name).toBe('TimeoutError');
  expect(r.ms).toBeLessThan(SPIN_MS / 3);
}

describe('the operation timeout interrupts the engine call', () => {
  it('evaluate: a large matrix product', async () => {
    expectTimeout(await timed(() => h.handleEvaluate({ expression: 'ones(600,600) * ones(600,600)' })));
  });

  it('simplify', async () => {
    expectTimeout(await timed(() => h.handleSimplify({ expression: 'SLOW + x + x' })));
  });

  it('derivative', async () => {
    expectTimeout(await timed(() => h.handleDerivative({ expression: 'SLOW * x^2', variable: 'x' })));
  });

  it('unit_conversion', async () => {
    expectTimeout(await timed(() => h.handleUnitConversion({ value: '5 m', target_unit: 'cm' })));
  });

  it('a fast call after a timeout returns the right result (control)', async () => {
    const e = await timed(() => h.handleEvaluate({ expression: 'sqrt(16) + 2^3' }));
    expect(e.isError).toBe(false);
    expect(e.text).toContain('12');
    const s = await timed(() => h.handleSimplify({ expression: 'x + x' }));
    expect(s.isError).toBe(false);
    expect(s.text).toContain('2 * x');
    const d = await timed(() => h.handleDerivative({ expression: 'x^2', variable: 'x' }));
    expect(d.text).toContain('2 * x');
    const u = await timed(() => h.handleUnitConversion({ value: '5 km', target_unit: 'm' }));
    expect(u.isError).toBe(false);
    expect(u.text).toContain('5000');
  });
});
