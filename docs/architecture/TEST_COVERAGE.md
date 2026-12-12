<!-- repo-map:no-verification -->
<!-- GENERATED FILE -- do not edit by hand.
     Regenerate with `repo-tools map`. -->

# Test Coverage Analysis

## Summary

| Metric | Count |
|--------|-------|
| Total Source Files | 15 |
| Total Test Files | 27 |
| Source Files with Tests | 12 |
| Source Files without Tests | 3 |
| Coverage (raw, direct-import) | **80.0%** |
---

## Source Files Not Imported By A Test

The following 3 source files are not directly imported by any test file:

### root/

- `src/index.ts`
- `src/register-tools.ts`

### telemetry/

- `src/telemetry/server.ts`

---

## Source Files Imported By A Test

| Source File | Test Files |
|-------------|------------|
| `src/errors.ts` | `dos.test.ts`, `evaluate-sandbox.test.ts`, `errors.test.ts`, `handler-utils.test.ts`, `rate-limiter.test.ts`, `metrics-guard.test.ts`, `metrics-wiring.test.ts`, `utils.test.ts`, `validation.test.ts` |
| `src/expression-cache.ts` | `expression-cache.test.ts`, `metrics-guard.test.ts`, `metrics-wiring.test.ts` |
| `src/handler-utils.ts` | `bounds.test.ts`, `dos.test.ts`, `evaluate-sandbox.test.ts`, `fuzzing.test.ts`, `injection.test.ts`, `engine-timeout-real.test.ts`, `engine-timeout.test.ts`, `evaluate-doc-examples.test.ts`, `evaluate-matrix.test.ts`, `evaluate-scan.test.ts`, `handler-utils.test.ts`, `solver.test.ts`, `metrics-guard.test.ts`, `metrics-wiring.test.ts` |
| `src/health.ts` | `health.test.ts` |
| `src/math-engine.ts` | `engine-timeout.test.ts`, `evaluate-scan.test.ts` |
| `src/rate-limiter.ts` | `dos.test.ts`, `rate-limiter.test.ts`, `metrics-guard.test.ts`, `metrics-wiring.test.ts` |
| `shared/constants.ts` | `constants.test.ts`, `operation-timeout.test.ts` |
| `shared/logger.ts` | `dos.test.ts`, `logger.test.ts`, `utils.test.ts` |
| `telemetry/metrics.ts` | `metrics-guard.test.ts`, `metrics-wiring.test.ts`, `metrics.test.ts` |
| `src/tool-handlers.ts` | `bounds.test.ts`, `dos.test.ts`, `evaluate-sandbox.test.ts`, `fuzzing.test.ts`, `injection.test.ts`, `engine-timeout-real.test.ts`, `engine-timeout.test.ts`, `evaluate-doc-examples.test.ts`, `evaluate-matrix.test.ts`, `evaluate-scan.test.ts`, `solver.test.ts`, `metrics-guard.test.ts`, `metrics-wiring.test.ts` |
| `src/utils.ts` | `dos.test.ts`, `utils.test.ts` |
| `src/validation.ts` | `metrics-guard.test.ts`, `validation.test.ts` |

---

## Test File Details

| Test File | Imports from Source |
|-----------|---------------------|
| `security/bounds.test.ts` | 2 files |
| `security/dos.test.ts` | 6 files |
| `security/evaluate-sandbox.test.ts` | 3 files |
| `security/fuzzing.test.ts` | 2 files |
| `security/injection.test.ts` | 2 files |
| `unit/check-npm-registry.test.ts` | 0 files |
| `unit/check-sbom-version.test.ts` | 0 files |
| `unit/engine-timeout-real.test.ts` | 2 files |
| `unit/engine-timeout.test.ts` | 3 files |
| `unit/errors.test.ts` | 1 files |
| `unit/evaluate-doc-examples.test.ts` | 2 files |
| `unit/evaluate-matrix.test.ts` | 2 files |
| `unit/evaluate-scan.test.ts` | 3 files |
| `unit/evaluate-server.test.ts` | 0 files |
| `unit/expression-cache.test.ts` | 1 files |
| `unit/handler-utils.test.ts` | 2 files |
| `unit/health.test.ts` | 1 files |
| `unit/rate-limiter.test.ts` | 2 files |
| `shared/constants.test.ts` | 1 files |
| `shared/logger.test.ts` | 1 files |
| `shared/operation-timeout.test.ts` | 1 files |
| `unit/solver.test.ts` | 2 files |
| `telemetry/metrics-guard.test.ts` | 7 files |
| `telemetry/metrics-wiring.test.ts` | 6 files |
| `telemetry/metrics.test.ts` | 1 files |
| `unit/utils.test.ts` | 3 files |
| `unit/validation.test.ts` | 2 files |
