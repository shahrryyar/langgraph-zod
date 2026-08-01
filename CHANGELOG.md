# Changelog

All notable changes to **`langgraph-zod`** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.1.0] - 2026-08-02

### ✨ Added
- **Core Boundary Schemas (`createGraphSchemas`)**: Derive production-ready `inputSchema`, `outputSchema`, and `stateSchema` from LangGraph state definitions with automatic channel key omission and required input key enforcement.
- **Zod-Native Channel Reducers (`zodChannel`)**: Type-safe channel primitives for arrays (`listChannel`), numeric counters (`counterChannel`), latest value (`lastValueChannel`), and custom accumulators (`accumulatorChannel`).
- **Validated Graph Wrapper (`createValidatedGraph`)**: Intercepts inputs & outputs during graph execution with strict/lenient validation handlers.
- **LLM Output Parser & Self-Healing (`safeParseLLMOutput`)**: Extracts JSON payloads from markdown blocks, validates against schemas, and performs custom repair logic with automated retries.
- **OpenAPI 3.1 & JSON Schema Generator (`generateOpenAPISpec`, `zodToJsonSchema`)**: Generates fully compliant OpenAPI 3.1 specifications with `/invoke` and `/batch` endpoint definitions.
- **Schema Registry & Breaking Change Diff Engine (`GraphSchemaRegistry`)**: Version schemas and detect breaking API changes (`diff()`) between schema versions.
- **HTTP Framework Adapters (`src/adapters`)**: Built-in integration helpers for Next.js App Router (`createNextRouteHandler`), Hono (`createHonoHandler`), and Express (`createExpressMiddleware`).
- **CLI Tool (`npx langgraph-zod`)**: Command-line interface supporting `openapi` specification exports and CI `diff` breaking change detection.
- **Composable Middleware Pipeline (`src/middleware`)**: Pre/post node execution hooks for logging, retry logic, and node-level schema validation.
- **CI/CD & Documentation**: GitHub Actions test matrix (Node 18, 20, 22), NPM automated release workflow, contributing guide, and full test suite (63 unit tests).
