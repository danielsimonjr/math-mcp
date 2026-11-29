/**
 * The operation timeout bounds the synchronous engine call itself.
 *
 * The four handlers evaluate, simplify, derivative and unit_conversion call the
 * MathTS engine synchronously. A timer cannot fire while a synchronous call runs,
 * so the timeout must interrupt the call. Each case makes the engine call slow
 * and expects a TimeoutError response well before the call could finish.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const TIMEOUT_MS = 50;
/** A spin far longer than the timeout. Only an interrupt can end it early. */
const SPIN_MS = 3000;

/** A correct call that a loaded machine stretches past the interrupt budget. */
const LOADED_MS = 200;

function busy(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    /* busy */
  }
}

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
  const slow =
    (fn: (...a: any[]) => any) =>
    (...args: any[]) => {
      const a = JSON.stringify(args);
      if (a.includes('SLOW')) spin();
      if (a.includes('LOADED')) busy(LOADED_MS);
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
 * The budget that the handlers read. The interrupt cases use TIMEOUT_MS. The
 * control cases use the production budget: `vm` measures wall time, so on a
 * loaded machine a correct call can take longer than TIMEOUT_MS (measured: 65
 * to 340 ms for a 1 + 1 call with 11 busy threads on 12 cores). The engine
 * instance stays the same, so the control still proves that the engine works
 * after an interrupt.
 */
const budget = vi.hoisted(() => ({ ms: 50 }));
vi.mock('../../src/utils.js', async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    get DEFAULT_OPERATION_TIMEOUT() {
      return budget.ms;
    },
  };
});

/**
 * A fresh import loads the MathTS engine cold: 4.7 to 8.1 s measured on a
 * 12-core machine at 62 % CPU from other work, which is close to the 10 s
 * default hook timeout.
 */
const ENGINE_IMPORT_TIMEOUT_MS = 60_000;
let h: typeof import('../../src/tool-handlers.js');
let PRODUCTION_TIMEOUT_MS: number;

beforeAll(async () => {
  h = await import('../../src/tool-handlers.js');
  PRODUCTION_TIMEOUT_MS = (await import('../../src/shared/constants.js')).parseOperationTimeout(
    undefined
  );
}, ENGINE_IMPORT_TIMEOUT_MS);

beforeEach(() => {
  budget.ms = TIMEOUT_MS;
});

/** Times the whole call: the thunk starts the synchronous engine call after the clock starts. */
async function timed(
  call: () => Promise<any>
): Promise<{ ms: number; text: string; isError: boolean; error?: unknown }> {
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
    expectTimeout(
      await timed(() => h.handleEvaluate({ expression: 'ones(600,600) * ones(600,600)' }))
    );
  });

  it('simplify', async () => {
    expectTimeout(await timed(() => h.handleSimplify({ expression: 'SLOW + x + x' })));
  });

  it('derivative', async () => {
    expectTimeout(
      await timed(() => h.handleDerivative({ expression: 'SLOW * x^2', variable: 'x' }))
    );
  });

  it('unit_conversion', async () => {
    expectTimeout(await timed(() => h.handleUnitConversion({ value: '5 m', target_unit: 'cm' })));
  });

  it('a fast call after a timeout returns the right result (control)', async () => {
    budget.ms = PRODUCTION_TIMEOUT_MS;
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

  it('a correct call slower than the interrupt budget succeeds in the control', async () => {
    budget.ms = PRODUCTION_TIMEOUT_MS;
    const r = await timed(() => h.handleSimplify({ expression: 'LOADED + x + x' }));
    expect(r.error).toBeUndefined();
    expect(r.text).toContain('2 * x');
  });
});
