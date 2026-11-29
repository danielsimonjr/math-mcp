/**
 * OPERATION_TIMEOUT is the vm timeout of every bounded engine call.
 *
 * `vm.runInContext` accepts only an integer from 1 to 2^32 - 1. Any other value
 * makes each bounded call throw ERR_OUT_OF_RANGE, so the parser rejects it at
 * startup with the variable name in the message.
 */
import { describe, it, expect, vi } from 'vitest';
import vm from 'node:vm';
import { parseOperationTimeout } from '../../../src/shared/constants.js';

describe('parseOperationTimeout', () => {
  it('uses 30000 when the variable is not set', () => {
    expect(parseOperationTimeout(undefined)).toBe(30000);
    expect(parseOperationTimeout('')).toBe(30000);
  });

  it('accepts a positive integer, up to 2^32 - 1', () => {
    expect(parseOperationTimeout('50')).toBe(50);
    expect(parseOperationTimeout('4294967295')).toBe(4294967295);
  });

  for (const bad of ['0', '-1', 'NaN', 'abc', '1.5', '4294967296', '1e3', ' 50']) {
    it(`rejects ${JSON.stringify(bad)} with the variable name`, () => {
      expect(() => parseOperationTimeout(bad)).toThrow(/OPERATION_TIMEOUT/);
    });
  }

  it('every accepted bound is a value vm accepts (control)', () => {
    // The check is that vm accepts the value, not how fast the call runs. Node starts a
    // watchdog thread for each call, and under full-suite CPU load the start and stop alone
    // can take more than 50 ms, so a timeout here is an accepted bound and not a failure.
    // A value that vm refuses throws ERR_OUT_OF_RANGE or ERR_INVALID_ARG_TYPE instead.
    for (const ok of ['50', '4294967295']) {
      const t = parseOperationTimeout(ok);
      try {
        expect(vm.runInNewContext('1 + 1', {}, { timeout: t })).toBe(2);
      } catch (err) {
        expect((err as { code?: string }).code).toBe('ERR_SCRIPT_EXECUTION_TIMEOUT');
      }
    }
  });
});

describe('DEFAULT_OPERATION_TIMEOUT uses the parser', () => {
  it('an invalid OPERATION_TIMEOUT stops the module load', async () => {
    vi.stubEnv('OPERATION_TIMEOUT', '0');
    vi.resetModules();
    try {
      await expect(import('../../../src/shared/constants.js')).rejects.toThrow(/OPERATION_TIMEOUT/);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
