# Math MCP Server - Component Reference

> This file is hand-written and lives in `docs/`, outside `docs/architecture/`. No doc gate reads it. Each signature was compared with the declarations that `tsc --declaration` emits from `src/`.

Comprehensive documentation of all components and modules in the Math MCP Server.

## Table of Contents

1. [Component Overview](#component-overview)
2. [Entry Point](#entry-point)
3. [Core Components](#core-components)
4. [Security Components](#security-components)
5. [Caching Components](#caching-components)
6. [Telemetry Components](#telemetry-components)
7. [Utility Components](#utility-components)

---

## Component Overview

```
┌────────────────────────────────────────────────────────────────────┐
│                          Entry Point                                │
│  index.ts · register-tools.ts (server + tools → dist/index.js)     │
└───────────────────────────────────┬────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────┐
│                      Core Components                                │
│  tool-handlers.ts    handler-utils.ts    errors.ts                 │
└───────────────────────────────────┬────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────┐
│                      Compute Engine                                 │
│  math-engine.ts (MathTS — @danielsimonjr/mathts-compat)            │
└───────────────────────────────────┬────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────┐
│                   Security Components                               │
│  validation.ts    rate-limiter.ts                                  │
└───────────────────────────────────┬────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────┐
│                   Support Components                                │
│  expression-cache.ts   utils.ts   health.ts                        │
│  telemetry/metrics.ts  telemetry/server.ts                         │
└────────────────────────────────────────────────────────────────────┘
```

---

## Entry Point

### `index.ts`

The server's one and only entry point.

| Property | Value |
|----------|-------|
| **Location** | `src/index.ts` |
| **Purpose** | MCP server factory, stdio transport, telemetry start and stop |
| **Output** | `dist/index.js` (also the package `bin`, run via `npm start` / `node dist/index.js`) |
| **Dependencies** | MCP SDK, register-tools.ts, telemetry/server.ts, utils.ts |

**Key Functions:**
```typescript
function createMathMcpServer(version: string): McpServer
function logPerformanceStats(): void
async function main(): Promise<void>
```

**Startup:** After the MCP transport connects, `startTelemetryServer()` is called (no-op unless `ENABLE_TELEMETRY=true`). SIGINT/SIGTERM handlers call `stopTelemetryServer()` to release the port cleanly on shutdown.

**Tool Definitions** (`registerMathTools` in `src/register-tools.ts` registers them):
| Tool | Description |
|------|-------------|
| `evaluate` | Evaluate expressions |
| `simplify` | Simplify expressions |
| `derivative` | Calculate derivatives |
| `solve` | Solve equations |
| `matrix_operations` | Matrix math |
| `statistics` | Statistical calculations |
| `unit_conversion` | Unit conversion |

In `register-tools.ts`, `callTool` routes every tool call through `withRateLimit(globalRateLimiter, …)` (`rate-limiter.ts`) and `withErrorHandling`, then dispatches to its handler in `tool-handlers.ts`. There is no acceleration/tier layer — MathTS handles all computation directly.

### `register-tools.ts`

Registers the 7 tools on the MCP server.

| Property | Value |
|----------|-------|
| **Location** | `src/register-tools.ts` |
| **Purpose** | Tool schemas (zod). Applies the rate limit and the error wrapper to each call. |
| **Dependencies** | MCP SDK, zod, rate-limiter.ts, tool-handlers.ts |

```typescript
function registerMathTools(server: McpServer): void
```

---

## Core Components

### `tool-handlers.ts`

Business logic for all 7 mathematical tools.

| Property | Value |
|----------|-------|
| **Location** | `src/tool-handlers.ts` |
| **Since** | v2.1.0 (refactored v3.3.0) |
| **Dependencies** | math-engine.ts, validation.ts, expression-cache.ts, handler-utils.ts |

**Exported Functions:**

| Function | Purpose |
|----------|---------|
| `handleEvaluate(args)` | Evaluate mathematical expressions |
| `handleSimplify(args)` | Simplify algebraic expressions |
| `handleDerivative(args)` | Calculate derivatives |
| `handleSolve(args)` | Solve equations |
| `handleMatrixOperations(args)` | Matrix operations |
| `handleStatistics(args)` | Statistics |
| `handleUnitConversion(args)` | Unit conversion |

Each handler validates its input, calls into the shared MathTS instance exported by `math-engine.ts`, and formats the result. There is no `accelerator`/router parameter on any handler — the acceleration layer (router/adapter/WASM/workers/GPU) was removed in the v4 MathTS cutover.

**Expression Sandboxing:**
- Whitelist of allowed AST node types
- Forbidden functions blocked: `import`, `createUnit`, `evaluate`, `parse`, `compile`, `help`
- Assignment operations blocked

---

### `handler-utils.ts`

Shared utilities for tool handlers.

| Property | Value |
|----------|-------|
| **Location** | `src/handler-utils.ts` |
| **Purpose** | Common handler patterns and response formatting |

**Exported Functions:**

| Function | Purpose |
|----------|---------|
| `executeHandler(config, fn)` | Execute handler with logging/error handling |
| `successResponse(result)` | Format successful MCP response |
| `errorResponse(error)` | Format an MCP error response (`{ error, errorType }`) |
| `withErrorHandling(handler, args)` | Wrap handler with try/catch, returning `errorResponse` on failure |

**ToolResponse Type:**
```typescript
type ToolResponse = CallToolResult; // from @modelcontextprotocol/server
```

`successResponse` sets `isError: false`. `errorResponse` sets `isError: true` and puts `JSON.stringify({ error, errorType })` in `content[0].text`.

---

### `errors.ts`

Custom error types for categorized error handling.

| Property | Value |
|----------|-------|
| **Location** | `src/errors.ts` |
| **Since** | v2.1.0 |

**Error Hierarchy:**
```
Error
└── MathMCPError (base)
    ├── ValidationError
    │   ├── SizeLimitError
    │   └── ComplexityError
    ├── TimeoutError
    └── RateLimitError
```

| Error Class | Use Case |
|-------------|----------|
| `MathMCPError` | Base error for all server errors |
| `ValidationError` | Invalid input format/type |
| `SizeLimitError` | Input exceeds size limits |
| `ComplexityError` | Expression too complex |
| `TimeoutError` | Operation exceeded timeout |
| `RateLimitError` | Rate limit exceeded (carries an optional `stats` snapshot) |

---

## Security Components

### `validation.ts`

Comprehensive input validation for all operations — the primary defense against oversized input (there is no timeout-based DoS protection; synchronous JS can't be interrupted mid-operation).

| Property | Value |
|----------|-------|
| **Location** | `src/validation.ts` |
| **Since** | v2.1.0 |

**Limits:**
```typescript
const LIMITS = {
  MAX_MATRIX_SIZE: 1000,         // 1000x1000 max
  MAX_ARRAY_LENGTH: 100000,      // 100K elements
  MAX_EXPRESSION_LENGTH: 10000,  // 10K characters
  MAX_NESTING_DEPTH: 50,         // Parentheses depth
  MAX_VARIABLE_NAME_LENGTH: 100,
  MAX_SCOPE_VARIABLES: 100,
};
```

**Validation Functions:**
| Function | Purpose |
|----------|---------|
| `safeJsonParse(json, ctx)` | Safe JSON parsing |
| `validateMatrix(data, ctx)` | Validate 2D number array |
| `validateSquareMatrix(m, ctx)` | Ensure matrix is square |
| `validateMatrixSize(m, ctx)` | Check size limits |
| `validateMatrixCompatibility(a, b, op)` | Check operation compatibility |
| `validateNumberArray(data, ctx)` | Validate number array |
| `validateArrayLength(arr, ctx)` | Check array length |
| `validateExpression(expr, ctx)` | Validate math expression |
| `validateVariableName(name, ctx)` | Validate variable name |
| `validateScope(scope, ctx)` | Validate scope object |
| `validateEnum(val, allowed, ctx)` | Validate enum value |

---

### `rate-limiter.ts`

Token bucket rate limiting for DoS protection.

| Property | Value |
|----------|-------|
| **Location** | `src/rate-limiter.ts` |
| **Since** | v3.1.0 |

**RateLimiter Class:**
```typescript
class RateLimiter {
  constructor(config?: Partial<RateLimiterConfig>)

  allowRequest(): boolean
  allowQueue(): boolean
  startRequest(): void
  endRequest(): void
  queueRequest(): void
  dequeueRequest(): void
  getStats(): {
    concurrent: number;
    queued: number;
    availableTokens: number;
    maxConcurrent: number;
    maxQueued: number;
    maxTokens: number;
  }
  reset(): void
}

async function withRateLimit<T>(limiter: RateLimiter, fn: () => Promise<T>): Promise<T>
```

**Default Configuration:** 100 requests / 60s window, max 10 concurrent, max 50 queued. Overridable via `MAX_REQUESTS_PER_WINDOW`, `RATE_LIMIT_WINDOW_MS`, `MAX_CONCURRENT_REQUESTS`, `MAX_QUEUE_SIZE`. Nothing in `src/` calls the queue methods, so a call over the limits is rejected and never queued.

The exported `globalRateLimiter` instance wraps every tool call from `register-tools.ts`.

---

## Caching Components

### `expression-cache.ts`

LRU cache for parsed mathematical expressions.

| Property | Value |
|----------|-------|
| **Location** | `src/expression-cache.ts` |
| **Since** | v3.1.0 |

**LRUCache Class:**
```typescript
class LRUCache<T> {
  constructor(maxSize: number)
  get(key: string): T | undefined
  set(key: string, value: T): void
  clear(): void
  getStats(): { size: number; maxSize: number; hits: number; misses: number; hitRate: number; }
}
```

**Exported Functions:**
```typescript
const expressionCache: LRUCache<any>  // EXPRESSION_CACHE_SIZE, default 1000 entries
function generateCacheKey(expression: string, scope?: Record<string, number>): string
function getCachedExpression<T>(expression: string, computeFn: () => T, scope?: Record<string, number>): T
function getCacheStats(): { size: number; maxSize: number; hits: number; misses: number; hitRate: number; }
```

**Environment Variable:**
- `EXPRESSION_CACHE_SIZE` - Cache size (default: 1000)

---

## Telemetry Components

### `telemetry/metrics.ts`

Prometheus metrics collection.

| Property | Value |
|----------|-------|
| **Location** | `src/telemetry/metrics.ts` |
| **Since** | v3.2.0 |

**Metrics:**
| Metric | Type | Labels | Description |
|--------|------|--------|-------------|
| `math_mcp_operation_duration_seconds` | Histogram | operation, tier, status | Operation duration |
| `math_mcp_operation_total` | Counter | operation, tier, status | Total operations |
| `math_mcp_rate_limit_hits_total` | Counter | - | Rate limit hits |
| `math_mcp_rate_limit_queue_total` | Counter | action | Queue actions |
| `math_mcp_cache_operations_total` | Counter | type, result | Cache hit/miss |
| `math_mcp_cache_size` | Gauge | type | Items in cache |
| `math_mcp_errors_total` | Counter | type, operation | Error counts |
| `math_mcp_input_size` | Histogram | type | Input sizes |
| `math_mcp_active_connections` | Gauge | - | Active connections |
| `math_mcp_requests_total` | Counter | tool, status | MCP requests |

These callers update the series:

- `handler-utils.ts` `executeHandler` calls `recordOperation` (tier `mathts`, status `success`, `error` or `timeout`) for each tool call, and `recordError` (the error name) for each failed call.
- `expression-cache.ts` `getCachedExpression` calls `recordCacheOperation('expression', hit, size)`. On a miss, the call occurs after the new entry is stored, so `size` includes that entry.
- `rate-limiter.ts` `withRateLimit` calls `recordRateLimitHit` before it rejects a request.
- `validation.ts` `validateExpression` calls `recordInputSize('expression', length)`.

Each caller runs its recorder through `safeRecord(name, fn)`. `safeRecord` logs a recorder failure at warn level and returns. A recorder failure does not change a tool result and does not replace an original error.

No file uses `activeConnections`, `mcpRequests` or `rateLimitQueue`. These three series stay at zero or empty.

Also registers default Node.js process metrics (memory, CPU, event loop) via `promClient.collectDefaultMetrics`.

**Helper Functions:**
```typescript
function recordOperation(operation: string, tier: string, durationMs: number, status: 'success' | 'error' | 'timeout'): void
function recordError(errorType: string, operation: string): void
function recordCacheOperation(type: string, hit: boolean, size?: number): void
function recordRateLimitHit(): void
function recordInputSize(type: string, size: number): void
function safeRecord(name: string, record: () => void): void
function getMetrics(): Promise<string>
function getMetricsJSON(): Promise<promClient.MetricObjectWithValues<promClient.MetricValue<string>>[]>
function resetMetrics(): void
```

---

### `telemetry/server.ts`

HTTP server for metrics and health endpoints.

| Property | Value |
|----------|-------|
| **Location** | `src/telemetry/server.ts` |
| **Port** | 9090 (configurable via `TELEMETRY_PORT`) |
| **Enabled by** | `ENABLE_TELEMETRY=true` |

**Endpoints:**
| Endpoint | Description |
|----------|-------------|
| `GET /metrics` | Prometheus text format |
| `GET /health` | Health status |
| `GET /health/live` | Liveness probe |
| `GET /health/ready` | Readiness probe |

---

### `health.ts`

Health check system for monitoring.

| Property | Value |
|----------|-------|
| **Location** | `src/health.ts` |
| **Since** | v3.2.0 |

**Functions:**
```typescript
async function getHealthStatus(): Promise<HealthResponse>
function getLiveness(): boolean
async function getReadiness(): Promise<boolean>
```

**Health Checks:**
- Rate limiter status
- Memory usage

**HealthResponse:**
```typescript
interface HealthResponse {
  status: HealthStatus; // 'healthy' | 'degraded' | 'unhealthy'
  timestamp: string;
  version: string;
  uptime: number;
  checks: {
    rateLimit: HealthCheck;
    memory: HealthCheck;
  };
}
```

---

## Utility Components

### `utils.ts`

General utilities and logging.

| Property | Value |
|----------|-------|
| **Location** | `src/utils.ts` |

**Exported:**
```typescript
export { logger, LogLevel } from './shared/logger.js'; // deprecated re-export
async function getPackageVersion(): Promise<string>
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, operationName?: string, abortFn?: () => void): Promise<T>
function runWithTimeout<T>(fn: () => T, timeoutMs: number, operationName?: string): T
function formatNumber(value: number, decimals?: number): string
function isPlainObject(value: unknown): value is Record<string, unknown>
const perfTracker: PerformanceTracker
const DEFAULT_OPERATION_TIMEOUT: number  // OPERATION_TIMEOUT, default 30000 ms
```

---

### `shared/logger.ts`

Logging configuration.

| Property | Value |
|----------|-------|
| **Location** | `src/shared/logger.ts` |

**Log Levels:** `debug`, `info`, `warn`, `error`

**Environment Variable:** `LOG_LEVEL`

---

### `shared/constants.ts`

Shared constants across modules.

| Property | Value |
|----------|-------|
| **Location** | `src/shared/constants.ts` |

---

## Related Documentation

- [DATAFLOW.md](DATAFLOW.md) - Data flow patterns
- [USER_GUIDE.md](USER_GUIDE.md) - User guide
