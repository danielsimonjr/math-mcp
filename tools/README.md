# tools/

Static-analysis tooling for the math-mcp source tree.

| File | Kind | Purpose |
|------|------|---------|
| `generate-dependency-graph.ts` | script | Maps `src/**/*.ts` imports, assigns layers, flags layering violations, and builds a per-file test-coverage map. |
| `dependency-graph.json` | generated | Machine-readable output. Keys: `files`, `folders`, `tests`, `layerViolations`, `stats`. |
| `dependency-graph.md` | generated | Human-readable output: stats, violations table, most-depended-on files, coverage map, folder dependencies. |
| `dependency-graph.mermaid` | generated | Top-level folder diagram for Mermaid renderers. |
| `DEPENDENCY_GRAPH_USAGE.md` | doc | How to run the script, what it scans, the layer model, and its limitations. |

## Run

```bash
bun run graph        # = npx tsx tools/generate-dependency-graph.ts
```

The three `dependency-graph.*` outputs are generated — regenerate them instead
of hand-editing. Run after any structural change in `src/`, and see
`DEPENDENCY_GRAPH_USAGE.md` for the layer model and how to update it.
