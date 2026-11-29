/**
 * @file metrics-guard.test.ts
 * @description A recorder that throws never changes a tool result or an error.
 *
 * Each recorder is mocked to throw. The production call site must log the
 * failure and continue with its real result or its real error.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const broken = vi.hoisted(() => ({ names: new Set<string>() }));

vi.mock('../../../src/telemetry/metrics.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/telemetry/metrics.js')>();
  const wrap =
    <A extends unknown[]>(name: string, fn: (...a: A) => void) =>
    (...a: A): void => {
      if (broken.names.has(name)) throw new Error(`${name} boom`);
      fn(...a);
    };
  return {
    ...actual,
    recordOperation: wrap('recordOperation', actual.recordOperation),
    recordError: wrap('recordError', actual.recordError),
    recordCacheOperation: wrap('recordCacheOperation', actual.recordCacheOperation),
    recordRateLimitHit: wrap('recordRateLimitHit', actual.recordRateLimitHit),
    recordInputSize: wrap('recordInputSize', actual.recordInputSize),
  };
});

import { handleEvaluate, handleDerivative } from '../../../src/tool-handlers.js';
import { getCachedExpression, expressionCache } from '../../../src/expression-cache.js';
import { RateLimiter, withRateLimit } from '../../../src/rate-limiter.js';
import { validateExpression } from '../../../src/validation.js';
import { ValidationError, RateLimitError } from '../../../src/errors.js';

describe('a throwing recorder does not change the result', () => {
  beforeEach(() => {
    broken.names.clear();
    expressionCache.clear();
  });

  it('recordOperation: a successful call keeps its result', async () => {
    broken.names.add('recordOperation');
    const r = await handleEvaluate({ expression: '2 + 2' });
    expect(r.isError).toBe(false);
    expect(JSON.stringify(r.content)).toContain('4');
  });

  it('recordOperation: a failed call keeps its original error', async () => {
    broken.names.add('recordOperation');
    await expect(handleDerivative({ expression: 'x^2', variable: '1bad' })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it('recordError: a failed call keeps its original error', async () => {
    broken.names.add('recordError');
    await expect(handleDerivative({ expression: 'x^2', variable: '1bad' })).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it('recordCacheOperation: the cache returns the computed value, then the cached value', () => {
    broken.names.add('recordCacheOperation');
    expect(getCachedExpression('3 + 3', () => 6)).toBe(6);
    expect(getCachedExpression('3 + 3', () => -1)).toBe(6);
  });

  it('recordRateLimitHit: a rejected request keeps its RateLimitError', async () => {
    broken.names.add('recordRateLimitHit');
    const limiter = new RateLimiter({ maxRequestsPerWindow: 1, windowMs: 60000 });
    await withRateLimit(limiter, async () => 1);
    await expect(withRateLimit(limiter, async () => 1)).rejects.toBeInstanceOf(RateLimitError);
  });

  it('recordInputSize: validation returns the trimmed expression', () => {
    broken.names.add('recordInputSize');
    expect(validateExpression('  1 + 1 ', 'expr')).toBe('1 + 1');
  });
});
