# Math-MCP Documentation

Index of the active documentation for the Math-MCP project.

## Guides

- [**Product Specification**](PRODUCT_SPECIFICATION.md) — product requirements and architecture overview
- [**Components**](COMPONENTS.md) — reference for all components and modules
- [**Data Flow**](DATAFLOW.md) — request lifecycle and processing pipelines
- [**Build Guide**](BUILD_GUIDE.md) — how to build the project from source
- [**User Guide**](USER_GUIDE.md) — using the Math MCP Server's tools
- [**Test Guide**](TEST_GUIDE.md) — testing strategy and guidelines
- [**Test Verification Plan**](TEST_VERIFICATION_PLAN.md) — test suites, counts, and CI coverage
- [**Style Guide**](STYLE_GUIDE.md) — code style and conventions

## Generated reference (doc gates)

[`architecture/`](architecture/) is produced and verified by `repo-tools`
(`repo-tools check . --docs=docs/architecture` and `repo-tools docs check src`).
Do not hand-edit it; regenerate it instead.

## Archive

[`archive/`](archive/) holds completed plans, specs, PR records, code reviews, and
dated audits. Each file starts with an `Archived 2026-12-28` note that names the
evidence for completion. Nothing in `archive/` is current guidance.

## Quick links

- [Main README](../README.md) — project overview and quick start
- [Contributing Guidelines](../CONTRIBUTING.md)
- [Security Policy](../SECURITY.md)
- [Changelog](../CHANGELOG.md)
- [TODO](../TODO.md) — open work

## Conventions

- Documentation is Markdown; diagrams use Mermaid.js where possible.
- The engine is MathTS (`@danielsimonjr/mathts-compat`); the entry point is `dist/index.js`.
- Version numbers live in `package.json` — docs point there instead of repeating them.
