/**
 * @file constants.ts
 * @description Shared constants across the application (Layer 1 - No dependencies)
 *
 * This module contains application-wide constants that are used across
 * multiple modules without creating circular dependencies.
 *
 * **Dependency Layer:** 1 (No internal dependencies)
 *
 * @module shared/constants
 * @since 3.1.1
 */

/** The largest timeout that `vm.runInContext` accepts (2^32 - 1 ms). */
const MAX_VM_TIMEOUT_MS = 4294967295;

/**
 * Parses the OPERATION_TIMEOUT value.
 *
 * The value is the `vm` timeout of each bounded engine call. `vm` accepts only
 * an integer from 1 to 2^32 - 1, and any other value makes every bounded call
 * fail. An unset or empty value gives 30000.
 *
 * @param raw - The raw environment value.
 * @returns The timeout in milliseconds.
 * @throws {Error} If the value is not a decimal integer from 1 to 2^32 - 1.
 */
export function parseOperationTimeout(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 30000;
  const value = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_VM_TIMEOUT_MS) {
    throw new Error(
      `OPERATION_TIMEOUT must be an integer from 1 to ${MAX_VM_TIMEOUT_MS} (milliseconds); got ${JSON.stringify(raw)}`
    );
  }
  return value;
}

/**
 * Default timeout for mathematical operations (30 seconds).
 * Can be overridden via OPERATION_TIMEOUT environment variable.
 * An invalid value stops the server at startup.
 *
 * @constant
 * @type {number}
 */
export const DEFAULT_OPERATION_TIMEOUT = parseOperationTimeout(process.env.OPERATION_TIMEOUT);

/**
 * Performance tracking configuration.
 * Can be disabled via DISABLE_PERF_TRACKING environment variable.
 *
 * @constant
 * @type {boolean}
 */
export const PERF_TRACKING_ENABLED = process.env.DISABLE_PERF_TRACKING !== 'true';

/**
 * Performance logging configuration.
 * Can be enabled via ENABLE_PERF_LOGGING environment variable.
 *
 * @constant
 * @type {boolean}
 */
export const PERF_LOGGING_ENABLED = process.env.ENABLE_PERF_LOGGING === 'true';
