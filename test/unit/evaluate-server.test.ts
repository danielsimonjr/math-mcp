/**
 * @file evaluate-server.test.ts
 * @description The MCP server process survives the evaluate tool for the
 * functions that the engine scope binds to asynchronous code.
 *
 * In the scope of `math.compileExpr`, `transpose`, `outer`, `matmul` and
 * `matvec` are asynchronous ComputePool functions. A call returned a Promise,
 * the Promise rejected later, and the unhandled rejection ended the server
 * with exit code 1. This test runs the built server (`dist/index.js`) and the
 * plugin bundle (`plugin/bundle/index.mjs`) as child processes. Run
 * `bun run build` and `bun run bundle` first.
 */

import { describe, it, expect } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const ENTRIES = ['dist/index.js', 'plugin/bundle/index.mjs'];

/** One evaluate call: the expression and the expected tool response. */
interface Case {
  expression: string;
  isError: boolean;
  text: RegExp;
}

const CASES: Case[] = [
  { expression: 'transpose([[1,2],[3,4]])', isError: false, text: /\[\[1, 3\], \[2, 4\]\]/ },
  { expression: 'outer([1,2],[3,4])', isError: true, text: /not allowed/ },
  { expression: 'matmul([[1,2],[3,4]],[[1,0],[0,1]])', isError: true, text: /not allowed/ },
  { expression: 'matvec([[1,2],[3,4]],[1,1])', isError: true, text: /not allowed/ },
  { expression: 'det(transpose([[1,2],[3,4]]))', isError: false, text: /-2/ },
  { expression: '2 + 2', isError: false, text: /4/ },
];

/** Collects JSON-RPC responses from the server stdout, keyed by id. */
function responses(proc: ChildProcessWithoutNullStreams): Map<number, any> {
  const byId = new Map<number, any>();
  let buffer = '';
  proc.stdout.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      try {
        const msg = JSON.parse(line);
        if (typeof msg.id === 'number') byId.set(msg.id, msg);
      } catch {
        // A non-JSON line is not a response.
      }
    }
  });
  return byId;
}

/** Waits until `check` returns true, or fails after `ms` milliseconds. */
async function until(check: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe.each(ENTRIES)('server process %s: evaluate of async-bound functions', (entry) => {
  it('answers every call and does not exit', async () => {
    const file = resolve(ROOT, entry);
    expect(existsSync(file), `${entry} is missing: build it first`).toBe(true);

    const proc = spawn(process.execPath, [file], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    let exitCode: number | null = null;
    proc.on('exit', (code) => {
      exitCode = code ?? -1;
    });
    const byId = responses(proc);
    const send = (msg: object) => proc.stdin.write(JSON.stringify(msg) + '\n');

    try {
      send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'evaluate-server-test', version: '1.0.0' },
        },
      });
      await until(() => byId.has(1), 15_000, 'initialize');
      send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });

      CASES.forEach((c, i) =>
        send({
          jsonrpc: '2.0',
          id: 10 + i,
          method: 'tools/call',
          params: { name: 'evaluate', arguments: { expression: c.expression } },
        })
      );
      await until(() => CASES.every((_, i) => byId.has(10 + i)), 15_000, 'tools/call responses');

      // A rejected Promise ends the process on the next ticks. Give it time.
      await new Promise((r) => setTimeout(r, 1_000));
      expect(exitCode, 'the server process exited').toBeNull();

      CASES.forEach((c, i) => {
        const msg = byId.get(10 + i);
        const text: string = msg.result?.content?.[0]?.text ?? '';
        expect(msg.result?.isError ?? false, c.expression).toBe(c.isError);
        expect(text, c.expression).toMatch(c.text);
      });
    } finally {
      proc.kill();
    }
  }, 40_000);
});
