/**
 * @file evaluate-server.test.ts
 * @description The MCP server process survives every evaluate call that
 * reaches asynchronous engine code.
 *
 * In the scope of `math.compileExpr`, some functions are `async function`s
 * (`outer`, `matmul`, `matvec`) and some are ordinary functions that return a
 * Promise (`parallelStatDistance`, `parallelConv`). A Promise in a result, or
 * inside an array of a result, rejected later, and the unhandled rejection
 * ended the server with exit code 1. This test runs the built server
 * (`dist/index.js`) and the plugin bundle (`plugin/bundle/index.mjs`) as child
 * processes. Run `bun run build` and `bun run bundle` first.
 *
 * The test waits for the ready line of the server on stderr, not for a fixed
 * time, because a cold start on a loaded host takes more than 15 seconds.
 */

import { describe, it, expect } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(__dirname, '../..');
const ENTRIES = ['dist/index.js', 'plugin/bundle/index.mjs'];

/** The stderr line that the server writes when it is ready (src/index.ts). */
const READY = /MathTS MCP Server running/;

/** The longest wait for one step, in milliseconds. A loaded CI host is slow. */
const STEP_MS = 60_000;

/** One evaluate call: the expression and the expected tool response. */
interface Case {
  expression: string;
  isError: boolean;
  text: RegExp;
}

const CASES: Case[] = [
  { expression: 'transpose([[1,2],[3,4]])', isError: false, text: /\[\[1, 3\], \[2, 4\]\]/ },
  { expression: 'transpose([1,2,3])', isError: false, text: /1, 2, 3/ },
  { expression: 'outer([1,2],[3,4])', isError: true, text: /not allowed/ },
  { expression: 'matmul([[1,2],[3,4]],[[1,0],[0,1]])', isError: true, text: /not allowed/ },
  { expression: 'matvec([[1,2],[3,4]],[1,1])', isError: true, text: /not allowed/ },
  { expression: 'det(transpose([[1,2],[3,4]]))', isError: false, text: /-2/ },
  // Ordinary functions that return a Promise: top level, in an array, as an argument.
  { expression: 'parallelStatDistance([1,2],[3])', isError: true, text: /asynchronous/ },
  { expression: '[parallelStatDistance([1,2],[3])]', isError: true, text: /asynchronous/ },
  { expression: '[[1, parallelConv([1,2],[1])]]', isError: true, text: /asynchronous/ },
  { expression: 'size(parallelStatDistance([1,2],[3]))', isError: true, text: /asynchronous/ },
  { expression: '[1,2].push(3)', isError: true, text: /Property access/ },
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

/** A started server: the process, its state, the responses by id, and a call sender. */
interface Server {
  proc: ChildProcessWithoutNullStreams;
  state: { exitCode: number | null; stderr: string };
  byId: Map<number, any>;
  call: (id: number, expression: string) => boolean;
}

/** Starts the server, waits for its ready line, and initializes the session. */
async function startServer(entry: string, env: Record<string, string> = {}): Promise<Server> {
  const file = resolve(ROOT, entry);
  expect(existsSync(file), `${entry} is missing: build it first`).toBe(true);
  const proc = spawn(process.execPath, [file], {
    cwd: ROOT,
    env: { ...process.env, LOG_LEVEL: 'info', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const state = { exitCode: null as number | null, stderr: '' };
  proc.on('exit', (code) => {
    state.exitCode = code ?? -1;
  });
  proc.stderr.on('data', (chunk: Buffer) => {
    state.stderr += chunk.toString();
  });
  const byId = responses(proc);
  const send = (msg: object): boolean => proc.stdin.write(JSON.stringify(msg) + '\n');
  const call = (id: number, expression: string): boolean =>
    send({
      jsonrpc: '2.0',
      id,
      method: 'tools/call',
      params: { name: 'evaluate', arguments: { expression } },
    });

  await until(() => READY.test(state.stderr) || state.exitCode !== null, STEP_MS, 'ready line');
  expect(state.exitCode, state.stderr).toBeNull();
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
  await until(() => byId.has(1), STEP_MS, 'initialize');
  send({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
  return { proc, state, byId, call };
}

describe.each(ENTRIES)('server process %s: evaluate of async engine code', (entry) => {
  it(
    'answers every call and does not exit',
    async () => {
      const { proc, state, byId, call } = await startServer(entry);
      try {
        CASES.forEach((c, i) => call(10 + i, c.expression));
        await until(() => CASES.every((_, i) => byId.has(10 + i)), STEP_MS, 'tool responses');

        // A rejected Promise ends the process on the next ticks. Give it time.
        await new Promise((r) => setTimeout(r, 1_000));
        expect(state.exitCode, 'the server process exited').toBeNull();

        CASES.forEach((c, i) => {
          const msg = byId.get(10 + i);
          const text: string = msg.result?.content?.[0]?.text ?? '';
          expect(msg.result?.isError ?? false, c.expression).toBe(c.isError);
          expect(text, c.expression).toMatch(c.text);
        });
      } finally {
        proc.kill();
      }
    },
    4 * STEP_MS
  );

  it(
    'logs an unhandled rejection and keeps running',
    async () => {
      const url = pathToFileURL(resolve(ROOT, entry)).href;
      const script =
        `await import(${JSON.stringify(url)});` +
        `setTimeout(() => { Promise.reject(new Error('probe-rejection')); }, 200);`;
      const proc = spawn(process.execPath, ['--input-type=module', '-e', script], {
        cwd: ROOT,
        env: { ...process.env, LOG_LEVEL: 'info' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let exitCode: number | null = null;
      let stderr = '';
      proc.on('exit', (code) => {
        exitCode = code ?? -1;
      });
      proc.stderr.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      try {
        await until(
          () => /Unhandled promise rejection.*probe-rejection/.test(stderr) || exitCode !== null,
          STEP_MS,
          'the rejection log line'
        );
        await new Promise((r) => setTimeout(r, 500));
        expect(exitCode, stderr).toBeNull();
        expect(stderr).toMatch(/Unhandled promise rejection.*probe-rejection/);
      } finally {
        proc.kill();
      }
    },
    4 * STEP_MS
  );

  it(
    'answers two 2+2 calls in sequence at OPERATION_TIMEOUT=200',
    async () => {
      const { proc, state, byId, call } = await startServer(entry, { OPERATION_TIMEOUT: '200' });
      try {
        for (const id of [20, 21]) {
          call(id, '2 + 2');
          await until(() => byId.has(id), STEP_MS, `response ${id}`);
          const msg = byId.get(id);
          expect(msg.result?.isError ?? false, msg.result?.content?.[0]?.text).toBe(false);
          expect(msg.result.content[0].text).toMatch(/4/);
        }
        expect(state.exitCode).toBeNull();
      } finally {
        proc.kill();
      }
    },
    4 * STEP_MS
  );
});
