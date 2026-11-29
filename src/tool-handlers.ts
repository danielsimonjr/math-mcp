/**
 * @file tool-handlers.ts
 * @description Tool handler implementations for the Math MCP Server
 *
 * Each handler validates inputs, executes with timeout protection,
 * and returns properly formatted responses.
 *
 * @module tool-handlers
 * @since 2.1.0 (refactored 3.3.0)
 */

import math from './math-engine.js';
import {
  validateExpression,
  validateScope,
  validateVariableName,
  validateMatrix,
  validateSquareMatrix,
  validateMatrixSize,
  validateMatrixCompatibility,
  validateNumberArray,
  validateArrayLength,
  validateEnum,
  safeJsonParse,
} from './validation.js';
import { ValidationError } from './errors.js';
import { runWithTimeout, DEFAULT_OPERATION_TIMEOUT } from './utils.js';
import { getCachedExpression } from './expression-cache.js';
import { executeHandler, successResponse, type ToolResponse } from './handler-utils.js';

// Re-export for backward compatibility
export { ToolResponse, withErrorHandling } from './handler-utils.js';

// ============================================================================
// Safe Expression Evaluation
// ============================================================================

const ALLOWED_NODE_TYPES = new Set([
  'ConstantNode',
  'SymbolNode',
  'OperatorNode',
  'ParenthesisNode',
  'FunctionNode',
  'ArrayNode',
  'AccessorNode',
  'IndexNode',
  'RangeNode',
]);

const FORBIDDEN_FUNCTIONS = new Set([
  'import',
  'createUnit',
  'evaluate',
  'parse',
  'compile',
  'help',
  // The engine validator of `compileExpr` also rejects these three. Reject
  // them here first, so the user sees the sandbox message and error type.
  'simplify',
  'derivative',
  'chain',
]);

/** Returns true when `fn` is an `async function`. */
function isAsyncFunction(fn: unknown): boolean {
  return typeof fn === 'function' && fn.constructor?.name === 'AsyncFunction';
}

/** The error for a function call that returned a Promise. */
const PROMISE_MESSAGE = 'The expression returned a Promise; asynchronous functions are not allowed';

/**
 * Returns a function that calls `target` and rejects a Promise return.
 *
 * The Promise gets a `.catch`, so its rejection is handled and cannot end the
 * process. The check reads the return value of each call, so it also finds a
 * Promise that a later step puts inside an array or passes as an argument.
 */
function rejectPromises(target: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown {
  const guarded = function (this: unknown, ...args: unknown[]): unknown {
    const result = target.apply(this, args);
    if (result && typeof (result as { then?: unknown }).then === 'function') {
      (result as Promise<unknown>).catch(() => undefined);
      throw new ValidationError(PROMISE_MESSAGE);
    }
    return result;
  };
  // Keep the shape of the target: `map(A, f)` reads `f.length`, and a typed
  // function carries its signatures as own properties.
  for (const key of Reflect.ownKeys(target)) {
    if (key === 'prototype' || key === 'caller' || key === 'arguments') continue;
    const d = Object.getOwnPropertyDescriptor(target, key);
    if (d) Object.defineProperty(guarded, key, { ...d, configurable: true });
  }
  return guarded;
}

/**
 * Returns true when `value`, or an element of an array or matrix in it, is a
 * Promise. Each Promise found gets a `.catch`. The guarded scope rejects a
 * Promise return of a call; this check also covers a Promise that a rawArgs
 * function (for example `map`) returns from its callback.
 */
function containsPromise(value: unknown, depth: number): boolean {
  if (value && typeof (value as { then?: unknown }).then === 'function') {
    (value as Promise<unknown>).catch(() => undefined);
    return true;
  }
  if (depth > 64 || !value || typeof value !== 'object') return false;
  const items = Array.isArray(value) ? value : (value as { _data?: unknown })._data;
  if (!Array.isArray(items)) return false;
  let found = false;
  for (const item of items) if (containsPromise(item, depth + 1)) found = true;
  return found;
}

/**
 * The transpose of a 1-D vector is the vector (as the evaluate tool gave
 * before #126). The instance `math.transpose` cannot read a 1-D input.
 */
function transposeVector(own: (x: unknown) => unknown): (x: unknown) => unknown {
  return (x: unknown) => {
    const vector = Array.isArray(x)
      ? !Array.isArray(x[0])
      : typeof (x as any)?.size === 'function' && (x as any).size().length === 1;
    return vector ? x : own(x);
  };
}

/**
 * The evaluate scope of guarded functions, and the names that are rejected.
 *
 * The scope of `math.compileExpr` binds some names to `async function`s (for
 * example the ComputePool `outer`, `matmul` and `matvec`) and some names to
 * ordinary functions that return a Promise (for example `parallelStatDistance`).
 * A Promise that rejects later ends the server.
 *
 * - `scope`: every function of the compileExpr scope, wrapped by
 *   {@link rejectPromises}. An async function with a synchronous instance
 *   function of the same name (`transpose`) uses the instance function.
 * - `blocked`: an async function with no synchronous equivalent. `validateNode`
 *   rejects the name, so the function never runs.
 *
 * A function with `rawArgs` takes parse nodes, and the compiler never reads
 * its scope entry; it is not wrapped.
 *
 * The scan runs once, when this module loads, and not inside the timeout of a
 * request.
 */
const ENGINE_GUARD = ((): { scope: Record<string, unknown>; blocked: Set<string> } => {
  const scope: Record<string, unknown> = {};
  const blocked = new Set<string>();
  for (const name of Object.keys(math)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) continue;
    let bound: unknown;
    try {
      bound = math.compileExpr(name).evaluate({});
    } catch {
      continue;
    }
    if (typeof bound !== 'function' || (bound as { rawArgs?: boolean }).rawArgs) continue;
    let target = bound as (...args: unknown[]) => unknown;
    if (isAsyncFunction(bound)) {
      const own = math[name];
      if (typeof own !== 'function' || isAsyncFunction(own)) {
        blocked.add(name);
        continue;
      }
      target = name === 'transpose' ? transposeVector(own) : own;
    }
    scope[name] = rejectPromises(target);
  }
  return { scope, blocked };
})();

/** Returns the child nodes of `n`: every child that `forEach` gives, and the callee and object. */
function childNodes(n: any): any[] {
  const children: any[] = [];
  if (typeof n.forEach === 'function') n.forEach((child: any) => children.push(child));
  for (const key of ['fn', 'object', 'index', 'content']) {
    const child = n[key];
    if (child && typeof child === 'object' && !children.includes(child)) children.push(child);
  }
  return children;
}

function validateNode(n: any): void {
  if (!n?.type) return;

  if (n.type === 'AssignmentNode' || n.type === 'FunctionAssignmentNode') {
    throw new ValidationError('Assignment operations are not allowed');
  }

  if (!ALLOWED_NODE_TYPES.has(n.type)) {
    throw new ValidationError(`Unsafe operation detected: ${n.type} is not allowed`);
  }

  // A SymbolNode is the name of a call (`f(x)`) or a reference to a function
  // value (`[f][1](x)`). Both forms must be rejected.
  const name =
    n.type === 'SymbolNode' ? n.name : n.type === 'FunctionNode' ? n.fn?.name || n.name : undefined;
  if (
    typeof name === 'string' &&
    (FORBIDDEN_FUNCTIONS.has(name) || ENGINE_GUARD.blocked.has(name))
  ) {
    throw new ValidationError(`Function '${name}' is not allowed`);
  }

  childNodes(n).forEach(validateNode);

  // `[1,2].push(3)`, `[1,2].length` and `[1,2]["push"](3)` read a JavaScript
  // property of a value: the compiler reads a string-constant index as a
  // property name. The tool evaluates mathematics only, so the property is
  // rejected. The check comes after the children, so an unsafe child gives
  // its own message.
  if (n.type === 'AccessorNode') {
    const prop = (n.index?.dimensions ?? []).find(
      (d: any) => d?.type === 'ConstantNode' && typeof d.value === 'string'
    );
    if (prop) throw new ValidationError(`Property access '.${prop.value}' is not allowed`);
  }
}

function safeEvaluate(expression: string, scope: Record<string, number>): any {
  const compiled = getCachedExpression(
    expression,
    () => {
      // `compileExpr` is the compiler of `math.evaluate`. `node.compile()`
      // builds a wrong matrix from an ArrayNode (#126), so do not use it here.
      // `compileExpr` parses the string again. The parser is deterministic, so
      // it builds the same tree that `validateNode` read; the security tests
      // in test/security/evaluate-sandbox.test.ts hold that.
      validateNode(math.parse(expression));
      return math.compileExpr(expression);
    },
    scope
  );
  // A scope value is a number (validateScope), so a scope key that shares a
  // function name is that number, as the user wrote it.
  const result = compiled.evaluate({ ...ENGINE_GUARD.scope, ...scope });
  if (containsPromise(result, 0)) throw new ValidationError(PROMISE_MESSAGE);
  return result;
}

// ============================================================================
// Tool Handlers
// ============================================================================

/** Evaluates mathematical expressions */
export async function handleEvaluate(args: {
  expression: string;
  scope?: object;
}): Promise<ToolResponse> {
  return executeHandler(
    {
      operationName: 'evaluate',
      logContext: { expression: args.expression, hasScope: !!args.scope },
    },
    async () => {
      const expr = validateExpression(args.expression, 'expression');
      const scope = args.scope ? validateScope(args.scope, 'scope') : {};
      const result = runWithTimeout(
        () => math.format(safeEvaluate(expr, scope)),
        DEFAULT_OPERATION_TIMEOUT,
        'evaluate'
      );
      return successResponse(result);
    }
  );
}

/** Simplifies mathematical expressions */
export async function handleSimplify(args: {
  expression: string;
  rules?: string[];
}): Promise<ToolResponse> {
  return executeHandler(
    { operationName: 'simplify', logContext: { expression: args.expression } },
    async () => {
      const expr = validateExpression(args.expression, 'expression');
      const simplified = runWithTimeout(
        () => (args.rules ? math.simplify(expr, args.rules) : math.simplify(expr)).toString(),
        DEFAULT_OPERATION_TIMEOUT,
        'simplify'
      );
      return successResponse(simplified);
    }
  );
}

/** Calculates derivatives */
export async function handleDerivative(args: {
  expression: string;
  variable: string;
}): Promise<ToolResponse> {
  return executeHandler(
    {
      operationName: 'derivative',
      logContext: { expression: args.expression, variable: args.variable },
    },
    async () => {
      const expr = validateExpression(args.expression, 'expression');
      const varName = validateVariableName(args.variable, 'variable');
      const result = runWithTimeout(
        () => math.derivative(expr, varName).toString(),
        DEFAULT_OPERATION_TIMEOUT,
        'derivative'
      );
      return successResponse(result);
    }
  );
}

// ============================================================================
// Equation Solver
//
// Root-finding is delegated to MathTS's `math.solve` — a first-class algebra
// function in @danielsimonjr/mathts-functions. It returns exact closed-form
// roots for polynomials of degree <= 3 (including complex conjugates) and falls
// back to a numeric real-root scan in [-100, 100] for degree >= 4 /
// transcendental equations. This handler validates input, detects degenerate
// cases for clearer messaging, and formats the roots for display.
// ============================================================================

const SOLVE_WINDOW_LO = -100;
const SOLVE_WINDOW_HI = 100;
const MAX_REPORTED_ROOTS = 10;

interface ComplexRoot {
  re: number;
  im: number;
}

function isComplexRoot(r: unknown): r is ComplexRoot {
  return typeof r === 'object' && r !== null && 'im' in r && 're' in r;
}

/** Format a real number: collapse near-integers, trim float noise. */
function fmtReal(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  const rounded = Math.round(x);
  if (Math.abs(x - rounded) < 1e-9) return String(rounded);
  return parseFloat(x.toFixed(10)).toString();
}

/** Format a root (real number or Complex) as a + bi. */
function fmtRoot(r: number | ComplexRoot): string {
  if (!isComplexRoot(r)) return fmtReal(r as number);
  const reZero = Math.abs(r.re) < 1e-9;
  const imAbs = Math.abs(r.im);
  const imMag = Math.abs(imAbs - 1) < 1e-9 ? '' : fmtReal(imAbs);
  if (reZero) return `${r.im < 0 ? '-' : ''}${imMag}i`;
  return `${fmtReal(r.re)} ${r.im < 0 ? '-' : '+'} ${imMag}i`;
}

/**
 * Cheap polynomial-degree check (Newton forward differences on the grid 0..4),
 * used ONLY to choose the "exact" vs "numeric (bounded)" label honestly. It
 * never computes roots — solving is delegated entirely to math.solve.
 */
function isLowDegreePolynomial(
  node: { evaluate: (s: Record<string, number>) => unknown },
  varName: string
): boolean {
  const at = (x: number): number => {
    try {
      const v = node.evaluate({ [varName]: x });
      return typeof v === 'number' ? v : NaN;
    } catch {
      return NaN;
    }
  };
  const f = [0, 1, 2, 3, 4].map(at);
  if (f.some((v) => !Number.isFinite(v))) return false;
  const d4 = f[4] - 4 * f[3] + 6 * f[2] - 4 * f[1] + f[0];
  const scale = Math.max(1, ...f.map((v) => Math.abs(v)));
  return Math.abs(d4) <= 1e-7 * scale;
}

/** Solves equations (delegates root-finding to math.solve) */
export async function handleSolve(args: {
  equation: string;
  variable: string;
}): Promise<ToolResponse> {
  return executeHandler(
    { operationName: 'solve', logContext: { equation: args.equation, variable: args.variable } },
    async () => {
      const equation = validateExpression(args.equation, 'equation');
      const varName = validateVariableName(args.variable, 'variable');

      const parts = equation.split('=');
      if (parts.length !== 2) {
        throw new ValidationError("Equation must contain exactly one '=' sign");
      }
      const expr = `${parts[0].trim()} - (${parts[1].trim()})`;

      // Parse + security-validate, priming the shared cache with a validated compile.
      const node = math.parse(expr);
      validateNode(node);
      // Same compiler as safeEvaluate: this entry shares its cache key (#126).
      getCachedExpression(expr, () => math.compileExpr(expr));

      const standardForm = (): string => {
        try {
          return `${math.simplify(expr).toString()} = 0`;
        } catch {
          return `${expr} = 0`;
        }
      };

      // Detect non-univariate / non-real-evaluable equations for a clear message.
      const probe = (x: number): { ok: boolean; undefinedSymbol: boolean } => {
        try {
          const v = node.evaluate({ [varName]: x });
          return { ok: typeof v === 'number' && Number.isFinite(v), undefinedSymbol: false };
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          return {
            ok: false,
            undefinedSymbol: /undefined symbol|not defined|undefined variable/i.test(msg),
          };
        }
      };
      const probes = [0.37, 1.51, -0.91, 2.73].map(probe);
      if (probes.every((p) => !p.ok)) {
        if (probes.some((p) => p.undefinedSymbol)) {
          return successResponse(
            `Cannot solve: the equation contains unknowns other than '${varName}'. ` +
              `This solver handles a single variable. Standard form: ${standardForm()}`
          );
        }
        return successResponse(
          `Could not evaluate the equation as a real function of '${varName}'. ` +
            `Standard form: ${standardForm()}`
        );
      }

      // Delegate root-finding to MathTS's first-class solver.
      const roots = math.solve(expr, varName) as Array<number | ComplexRoot>;

      if (roots.length === 0) {
        // No isolated roots: identity (f ≡ 0) or contradiction (f ≡ const ≠ 0).
        const samples = [0.37, 1.51, -0.91, 2.73].map(
          (x) => node.evaluate({ [varName]: x }) as number
        );
        const allZero = samples.every((v) => Math.abs(v) < 1e-9);
        return successResponse(
          allZero
            ? `All real numbers are solutions of ${varName} (identity).`
            : `No solution: the equation reduces to a non-zero constant.`
        );
      }

      const label = roots.length === 1 ? 'Solution' : 'Solutions';

      // Degree <= 3 polynomials are solved exactly (closed form); everything else
      // comes from the bounded numeric real-root scan — label honestly.
      if (isLowDegreePolynomial(node, varName)) {
        return successResponse(
          `${label}: ${roots.map((r) => `${varName} = ${fmtRoot(r)}`).join(', ')}`
        );
      }

      const shown =
        roots.length <= MAX_REPORTED_ROOTS
          ? roots
          : [...roots]
              .sort((a, b) => Math.abs(a as number) - Math.abs(b as number))
              .slice(0, MAX_REPORTED_ROOTS)
              .sort((a, b) => (a as number) - (b as number));
      const omitted = roots.length - shown.length;
      let msg =
        `${label} (numeric, real roots in [${SOLVE_WINDOW_LO}, ${SOLVE_WINDOW_HI}]): ` +
        shown.map((r) => `${varName} ≈ ${fmtRoot(r)}`).join(', ');
      if (omitted > 0) {
        msg +=
          ` … and ${omitted} more (the equation has many roots in this window — ` +
          `likely periodic; showing the first ${MAX_REPORTED_ROOTS}).`;
      }
      return successResponse(msg);
    }
  );
}

// ============================================================================
// Matrix Operations
// ============================================================================

type MatrixOp =
  'multiply' | 'inverse' | 'determinant' | 'transpose' | 'eigenvalues' | 'add' | 'subtract';

// Matrix operations call MathTS directly; MathTS performs its own internal
// tier dispatch (WASM → ComputePool → JS) per operation/size, so math-mcp no
// longer wires a bespoke acceleration layer.
const matrixOps: Record<MatrixOp, (a: number[][], b: number[][] | undefined) => unknown> = {
  multiply: (a, b) => {
    if (!b) throw new ValidationError('matrix_b is required for multiply');
    validateMatrixCompatibility(a, b, 'multiply');
    return math.multiply(a, b);
  },
  inverse: (a) => {
    validateSquareMatrix(a, 'matrix_a');
    return math.inv(a);
  },
  determinant: (a) => {
    validateSquareMatrix(a, 'matrix_a');
    return math.det(a);
  },
  transpose: (a) => math.transpose(a),
  eigenvalues: (a) => {
    validateSquareMatrix(a, 'matrix_a');
    return math.eigs(a).values;
  },
  add: (a, b) => {
    if (!b) throw new ValidationError('matrix_b is required for add');
    validateMatrixCompatibility(a, b, 'add');
    return math.add(a, b);
  },
  subtract: (a, b) => {
    if (!b) throw new ValidationError('matrix_b is required for subtract');
    validateMatrixCompatibility(a, b, 'subtract');
    return math.subtract(a, b);
  },
};

/** Performs matrix operations */
export async function handleMatrixOperations(args: {
  operation: string;
  matrix_a: string;
  matrix_b?: string;
}): Promise<ToolResponse> {
  const op = validateEnum(args.operation, Object.keys(matrixOps) as MatrixOp[], 'operation');

  return executeHandler(
    { operationName: `matrix_${op}`, logContext: { operation: op } },
    async () => {
      const matrixA = validateMatrixSize(
        validateMatrix(safeJsonParse(args.matrix_a, 'matrix_a'), 'matrix_a'),
        'matrix_a'
      );
      const matrixB = args.matrix_b
        ? validateMatrixSize(
            validateMatrix(safeJsonParse(args.matrix_b, 'matrix_b'), 'matrix_b'),
            'matrix_b'
          )
        : undefined;

      const result = matrixOps[op](matrixA, matrixB);
      return successResponse(math.format(result));
    }
  );
}

// ============================================================================
// Statistics Operations
// ============================================================================

type StatsOp = 'mean' | 'median' | 'mode' | 'std' | 'variance' | 'min' | 'max' | 'sum' | 'product';

const statsOps: Record<StatsOp, (data: number[]) => unknown> = {
  mean: (data) => math.mean(data),
  median: (data) => math.median(data),
  mode: (data) => {
    const result = math.mode(data);
    return Array.isArray(result) ? result : [result];
  },
  std: (data) => math.std(data),
  variance: (data) => math.variance(data),
  min: (data) => math.min(data),
  max: (data) => math.max(data),
  sum: (data) => math.sum(data),
  product: (data) => math.prod(data),
};

/** Performs statistical calculations */
export async function handleStatistics(args: {
  operation: string;
  data: string;
}): Promise<ToolResponse> {
  const op = validateEnum(args.operation, Object.keys(statsOps) as StatsOp[], 'operation');

  return executeHandler(
    { operationName: `stats_${op}`, logContext: { operation: op } },
    async () => {
      const data = validateArrayLength(
        validateNumberArray(safeJsonParse(args.data, 'data'), 'data'),
        'data'
      );
      const result = statsOps[op](data);
      return successResponse(math.format(result));
    }
  );
}

// ============================================================================
// Unit Conversion
// ============================================================================

const UNIT_LIMITS = { value: 100, unit: 50, parens: 10 };
const UNIT_PATTERNS = {
  value: /^[0-9\s+\-*/.^a-zA-Z()]+$/,
  unit: /^[a-zA-Z0-9\s/^*-]+$/,
};

/** Converts between units of measurement */
export async function handleUnitConversion(args: {
  value: string;
  target_unit: string;
}): Promise<ToolResponse> {
  return executeHandler(
    {
      operationName: 'unit_conversion',
      logContext: { value: args.value, targetUnit: args.target_unit },
    },
    async () => {
      // Validate inputs
      if (typeof args.value !== 'string' || !args.value.trim()) {
        throw new ValidationError('value must be a non-empty string');
      }
      if (typeof args.target_unit !== 'string' || !args.target_unit.trim()) {
        throw new ValidationError('target_unit must be a non-empty string');
      }

      // Length limits
      if (args.value.length > UNIT_LIMITS.value) {
        throw new ValidationError(`value exceeds maximum length of ${UNIT_LIMITS.value}`);
      }
      if (args.target_unit.length > UNIT_LIMITS.unit) {
        throw new ValidationError(`target_unit exceeds maximum length of ${UNIT_LIMITS.unit}`);
      }

      // Pattern validation
      if (!UNIT_PATTERNS.value.test(args.value)) {
        throw new ValidationError('value contains invalid characters');
      }
      if (!UNIT_PATTERNS.unit.test(args.target_unit)) {
        throw new ValidationError('target_unit contains invalid characters');
      }

      // Parentheses validation
      const openParens = (args.value.match(/\(/g) || []).length;
      const closeParens = (args.value.match(/\)/g) || []).length;
      if (openParens !== closeParens) {
        throw new ValidationError('value has mismatched parentheses');
      }
      if (openParens > UNIT_LIMITS.parens) {
        throw new ValidationError(
          `value has too many nested expressions (max ${UNIT_LIMITS.parens})`
        );
      }

      const result = runWithTimeout(
        () => math.unit(args.value).to(args.target_unit).toString(),
        DEFAULT_OPERATION_TIMEOUT,
        'unit_conversion'
      );

      return successResponse(result);
    }
  );
}
