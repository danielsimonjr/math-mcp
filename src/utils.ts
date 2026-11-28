/**
 * @file utils.ts
 * @description Utility functions for the Math MCP Server (Layer 2)
 *
 * This module provides common utility functions including:
 * - Timeout protection for async operations
 * - Performance monitoring utilities
 * - Package version management
 * - Helper functions
 *
 * **Dependency Layer:** 2 (Depends on Layer 1: shared/logger, shared/constants, errors)
 *
 * @module utils
 * @since 2.1.0
 */

import vm from 'node:vm';
import { TimeoutError } from './errors.js';
import { logger } from './shared/logger.js';
import { DEFAULT_OPERATION_TIMEOUT as DEFAULT_TIMEOUT } from './shared/constants.js';

/**
 * Re-export logger for backwards compatibility.
 * @deprecated Import directly from './shared/logger.js' instead
 */
export { logger } from './shared/logger.js';

/**
 * Re-export LogLevel for backwards compatibility.
 * @deprecated Import directly from './shared/logger.js' instead
 */
export { LogLevel } from './shared/logger.js';

/**
 * Default timeout for mathematical operations (30 seconds).
 * Re-exported from shared/constants for backwards compatibility.
 * @deprecated Import directly from './shared/constants.js' instead
 */
export const DEFAULT_OPERATION_TIMEOUT = DEFAULT_TIMEOUT;

/**
 * Wraps a promise with a timeout. If the promise doesn't resolve within
 * the specified time, it will be rejected with a TimeoutError.
 *
 * **DoS protection:** the optional `abortFn` callback is invoked on
 * timeout. Callers should pass an abort handle that cancels the
 * underlying work — without it, racing a Promise only frees the
 * *wrapper*; the underlying CPU-bound task (e.g. a worker-thread matrix
 * multiply) keeps running and continues to occupy a worker slot. A
 * sustained stream of timing-out requests then exhausts the worker pool,
 * which is a denial-of-service vector.
 *
 * @template T - The type of value the promise resolves to
 * @param {Promise<T>} promise - The promise to wrap with timeout protection
 * @param {number} timeoutMs - Timeout duration in milliseconds
 * @param {string} [operationName] - Optional name for the operation (for error messages)
 * @param {() => void} [abortFn] - Optional callback invoked on timeout to
 *   cancel the underlying work (e.g. terminate a worker, abort a fetch).
 *   Best-effort — exceptions are caught and logged.
 * @returns {Promise<T>} A promise that resolves with the original value or rejects with TimeoutError
 * @throws {TimeoutError} If the operation exceeds the timeout
 *
 * @example
 * ```typescript
 * const ac = new AbortController();
 * const result = await withTimeout(
 *   pool.execute({ ..., signal: ac.signal }),
 *   5000,
 *   'matrix_multiply',
 *   () => ac.abort(),
 * );
 * ```
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  operationName?: string,
  abortFn?: () => void
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      const name = operationName ? ` (${operationName})` : '';
      // Fire abort BEFORE rejecting so the cancel propagates while the
      // wrapper rejection is still pending — this lets the underlying
      // worker pool free the slot synchronously with the timeout.
      if (abortFn) {
        try {
          abortFn();
        } catch (err) {
          logger.warn('withTimeout abortFn threw', {
            operation: operationName,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      reject(new TimeoutError(`Operation${name} exceeded timeout of ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } catch (err) {
    // If the inner promise rejected for a non-timeout reason, the abort
    // callback never fired — but no work needs cancelling either, so just
    // re-throw.
    if (!timedOut && abortFn) {
      // No-op: the work failed on its own.
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle!);
  }
}

/** One reused context for runWithTimeout. Each call sets `run` and runs it. */
const boundedContext = vm.createContext({ run: (): unknown => undefined });

/**
 * Runs a synchronous function and interrupts it after `timeoutMs`.
 *
 * A timer cannot fire while synchronous code runs, so `withTimeout` cannot
 * bound a synchronous engine call. This function runs `fn` through
 * `vm.runInContext` with the `timeout` option. V8 stops the call at the next
 * JavaScript interrupt check after the time ends.
 *
 * The bound covers synchronous JavaScript only. A native call (for example
 * `JSON.parse` of a large string) runs to its end before V8 can stop it, so
 * the call can run far past `timeoutMs` (measured: 3250 ms under a 50 ms
 * bound). A Promise that `fn` returns is not bounded, and a `finally` block
 * inside `fn` does not run when the call is stopped.
 *
 * @param fn - The synchronous work, for example one MathTS engine call.
 * @param timeoutMs - The time limit in milliseconds.
 * @param operationName - Optional name for the error message.
 * @returns The value that `fn` returns.
 * @throws {TimeoutError} If `fn` runs longer than `timeoutMs`.
 */
export function runWithTimeout<T>(fn: () => T, timeoutMs: number, operationName?: string): T {
  boundedContext.run = fn;
  try {
    return vm.runInContext('run()', boundedContext, { timeout: timeoutMs }) as T;
  } catch (err) {
    if ((err as { code?: string } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
      const name = operationName ? ` (${operationName})` : '';
      throw new TimeoutError(`Operation${name} exceeded timeout of ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    boundedContext.run = (): unknown => undefined;
  }
}

/**
 * Performance statistics tracker.
 * Tracks operation counts and timing for monitoring.
 */
class PerformanceTracker {
  private operationCounts: Map<string, number> = new Map();
  private operationTimes: Map<string, number> = new Map();

  /**
   * Records an operation execution.
   *
   * @param {string} operation - Name of the operation
   * @param {number} durationMs - Duration in milliseconds
   *
   * @example
   * ```typescript
   * const start = performance.now();
   * await doWork();
   * perfTracker.recordOperation('matrix_multiply', performance.now() - start);
   * ```
   */
  recordOperation(operation: string, durationMs: number): void {
    this.operationCounts.set(operation, (this.operationCounts.get(operation) || 0) + 1);
    this.operationTimes.set(operation, (this.operationTimes.get(operation) || 0) + durationMs);
  }

  /**
   * Gets statistics for a specific operation.
   *
   * @param {string} operation - Name of the operation
   * @returns {Object} Statistics object
   *
   * @example
   * ```typescript
   * const stats = perfTracker.getStats('matrix_multiply');
   * // { count: 150, totalTime: 1500, avgTime: 10 }
   * ```
   */
  getStats(operation: string): {
    count: number;
    totalTime: number;
    avgTime: number;
  } {
    const count = this.operationCounts.get(operation) || 0;
    const totalTime = this.operationTimes.get(operation) || 0;
    return {
      count,
      totalTime,
      avgTime: count > 0 ? totalTime / count : 0,
    };
  }

  /**
   * Gets statistics for all operations.
   *
   * @returns {Map<string, Object>} Map of operation names to their stats
   *
   * @example
   * ```typescript
   * const allStats = perfTracker.getAllStats();
   * for (const [op, stats] of allStats) {
   *   console.log(`${op}: ${stats.count} calls, ${stats.avgTime}ms avg`);
   * }
   * ```
   */
  getAllStats(): Map<string, { count: number; totalTime: number; avgTime: number }> {
    const stats = new Map();
    for (const operation of this.operationCounts.keys()) {
      stats.set(operation, this.getStats(operation));
    }
    return stats;
  }

  /**
   * Resets all statistics.
   *
   * @example
   * ```typescript
   * perfTracker.reset();
   * ```
   */
  reset(): void {
    this.operationCounts.clear();
    this.operationTimes.clear();
  }
}

/**
 * Global performance tracker instance.
 *
 * @constant
 * @type {PerformanceTracker}
 */
export const perfTracker = new PerformanceTracker();

declare const __PKG_VERSION__: string;

/**
 * Returns the server version.
 * The bundle build injects the version as `__PKG_VERSION__`. A run from `dist/`
 * reads `package.json` one level up instead.
 *
 * @returns {Promise<string>} The version string
 *
 * @example
 * ```typescript
 * const version = await getPackageVersion();
 * // Returns: "2.1.0"
 * ```
 */
export async function getPackageVersion(): Promise<string> {
  // The version is INJECTED at bundle time (scripts/bundle.mjs, esbuild `define`).
  // It used to be read from `../package.json` at runtime, which worked only because the
  // installed plugin WAS the repository root. The plugin now installs `plugin/` alone and
  // has no package.json, so that read failed and the server reported the hardcoded
  // fallback `2.0.1` - two major versions stale - while logging a WARN nobody read.
  // serverInfo.version is the signal used to prove a deploy landed, so a stale deploy and
  // a healthy one looked identical.
  if (typeof __PKG_VERSION__ === 'string') return __PKG_VERSION__;

  // Non-bundled path (dist/ during development): package.json is one level up.
  try {
    const packageJsonPath = new URL('../package.json', import.meta.url);
    const packageJson = await import(packageJsonPath.href, {
      with: { type: 'json' },
    });
    return packageJson.default.version || '0.0.0-dev';
  } catch (error) {
    logger.warn('Failed to read package.json version', {
      error: error instanceof Error ? error.message : String(error),
    });
    return '0.0.0-dev';
  }
}

/**
 * Formats a number to a fixed number of decimal places.
 *
 * @param {number} value - The number to format
 * @param {number} [decimals=4] - Number of decimal places
 * @returns {string} Formatted number string
 *
 * @example
 * ```typescript
 * formatNumber(3.14159265359, 2); // "3.14"
 * formatNumber(1000, 0);          // "1000"
 * ```
 */
export function formatNumber(value: number, decimals = 4): string {
  return value.toFixed(decimals);
}

/**
 * Checks if a value is a plain object (not an array or null).
 *
 * @param {unknown} value - The value to check
 * @returns {boolean} True if value is a plain object
 *
 * @example
 * ```typescript
 * isPlainObject({ a: 1 });  // true
 * isPlainObject([1, 2, 3]); // false
 * isPlainObject(null);      // false
 * ```
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
