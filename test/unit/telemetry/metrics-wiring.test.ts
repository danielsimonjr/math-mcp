/**
 * @file metrics-wiring.test.ts
 * @description The Prometheus series move when the tool handlers run.
 *
 * Each case calls production code (a handler, the cache or the rate limiter)
 * and reads the series back from the registry. No case calls a recorder.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  resetMetrics,
  operationCount,
  operationDuration,
  errorCount,
  cacheOperations,
  rateLimitHits,
  inputSize,
  cacheSize,
} from '../../../src/telemetry/metrics.js';
import { executeHandler } from '../../../src/handler-utils.js';
import { TimeoutError } from '../../../src/errors.js';
import { handleEvaluate, handleDerivative } from '../../../src/tool-handlers.js';
import { getCachedExpression, expressionCache } from '../../../src/expression-cache.js';
import { RateLimiter, withRateLimit } from '../../../src/rate-limiter.js';

type Labels = Record<string, string | number>;

/** Sums the values of one series whose labels include every given label. */
async function valueOf(
  metric: { get(): Promise<{ values: { labels: Labels; value: number; metricName?: string }[] }> },
  labels: Labels,
  metricName?: string
): Promise<number> {
  const { values } = await metric.get();
  return values
    .filter((v) => (metricName ? v.metricName === metricName : true))
    .filter((v) => Object.entries(labels).every(([k, x]) => v.labels[k] === x))
    .reduce((sum, v) => sum + v.value, 0);
}

describe('the tool handlers update the Prometheus series', () => {
  beforeEach(() => {
    resetMetrics();
    expressionCache.clear();
  });

  it('a successful call counts one success and observes its duration', async () => {
    const r = await handleEvaluate({ expression: '2 + 3' });
    expect(r.isError).toBe(false);
    expect(await valueOf(operationCount, { operation: 'evaluate', status: 'success' })).toBe(1);
    expect(
      await valueOf(
        operationDuration,
        { operation: 'evaluate', status: 'success' },
        'math_mcp_operation_duration_seconds_count'
      )
    ).toBe(1);
  });

  it('a failed call counts one error with the error type', async () => {
    await expect(handleDerivative({ expression: 'x^2', variable: '1bad' })).rejects.toThrow();
    expect(await valueOf(operationCount, { operation: 'derivative', status: 'error' })).toBe(1);
    expect(await valueOf(errorCount, { operation: 'derivative', type: 'ValidationError' })).toBe(1);
    expect(await valueOf(operationCount, { operation: 'derivative', status: 'success' })).toBe(0);
  });

  it('the expression cache counts a miss and then a hit', async () => {
    getCachedExpression('1 + 1', () => 2);
    getCachedExpression('1 + 1', () => 2);
    expect(await valueOf(cacheOperations, { type: 'expression', result: 'miss' })).toBe(1);
    expect(await valueOf(cacheOperations, { type: 'expression', result: 'hit' })).toBe(1);
  });

  it('a rejected request counts one rate-limit hit', async () => {
    const limiter = new RateLimiter({ maxRequestsPerWindow: 1, windowMs: 60000 });
    await withRateLimit(limiter, async () => 1);
    await expect(withRateLimit(limiter, async () => 1)).rejects.toThrow(/Rate limit/);
    expect(await valueOf(rateLimitHits, {})).toBe(1);
  });

  it('a validated expression observes its size', async () => {
    await handleEvaluate({ expression: '2 + 3' });
    expect(
      await valueOf(inputSize, { type: 'expression' }, 'math_mcp_input_size_count')
    ).toBeGreaterThanOrEqual(1);
  });

  it('a TimeoutError counts one timeout, not an error', async () => {
    await expect(
      executeHandler({ operationName: 'slow_op' }, async () => {
        throw new TimeoutError('took too long');
      })
    ).rejects.toBeInstanceOf(TimeoutError);
    expect(await valueOf(operationCount, { operation: 'slow_op', status: 'timeout' })).toBe(1);
    expect(await valueOf(operationCount, { operation: 'slow_op', status: 'error' })).toBe(0);
    expect(await valueOf(errorCount, { operation: 'slow_op', type: 'TimeoutError' })).toBe(1);
  });

  it('the cache_size gauge reads the size after the miss stores its entry', async () => {
    getCachedExpression('5 + 5', () => 10);
    expect(await valueOf(cacheSize, { type: 'expression' })).toBe(1);
    getCachedExpression('6 + 6', () => 12);
    expect(await valueOf(cacheSize, { type: 'expression' })).toBe(2);
    getCachedExpression('6 + 6', () => 12);
    expect(await valueOf(cacheSize, { type: 'expression' })).toBe(2);
  });
});
