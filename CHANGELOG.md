# Changelog

All notable changes to **`langgraph-zod`** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [0.2.0] - 2026-08-02

### ✨ Added
- **Streaming SSE Validation (`src/streaming/`)**: Incremental, spec-tolerant `SSEParser` (CRLF/CR/LF, multi-line data, comments, id/retry) plus `createSSEStreamTransformer()` — a `TransformStream` that validates each frame's data payload against per-event Zod schemas before emission, drops malformed/invalid events (with `onInvalidEvent` diagnostics), and applies natural stream backpressure. Validators are pre-bound at construction for <1ms per-chunk overhead. Includes object-mode `createChunkValidator()` / `validateEventStream()` (with drop/throw policies) and `defaultStreamEventSchemas` for common LangGraph `streamEvents()` event types.
- **Streaming HTTP Adapters (`src/adapters/streaming.ts`)**: `createNextStreamHandler()` (Next.js App Router SSE route with pull-based `ReadableStream` backpressure, 422 input validation, mid-stream error frames) and `createHonoStreamHandler()` (compatible with Hono `streamSSE()`, registers `onAbort` hooks).
- **Framework-Agnostic `AgentBoundary` (`src/agent-boundary.ts`)**: Universal input/output validation boundary for any agent framework — `wrapAsyncFn()`, `wrapGenerator()` (function or instance, per-chunk validation with `skipInvalidChunks`), and `wrapStream()`. Strict-by-default with callback-driven lenient mode.
- **Vercel AI SDK Adapter (`src/adapters/vercel-ai.ts`)**: `createValidatedTool()` (validates `tool()` arguments and optional result schema), `validateStreamTextParams()`, `createVercelStreamTransformer()` (validates `fullStream` parts by `type` discriminator), and `wrapStreamText()`. Structural typing — no hard `ai` dependency.
- **Production Telemetry (`src/telemetry/`)**: `createValidationTelemetry()` with structural OpenTelemetry interfaces emitting validation spans, total/failure counters, and latency histograms with `validation.error_count` and `channel.failed_key` attributes; Pino (`pinoValidationErrorSerializer`) and Winston (`winstonValidationErrorFormat`) formatters for `SchemaValidationError`.
- **Safe Zod AST Introspection (`src/zod-ast.ts`)**: All internal Zod inspection centralized behind a version-tolerant layer (constructor.name → `_def.typeName` → v4 lowercase `_def.type` mapping) for forward compatibility with Zod v4.
- **`StreamValidationError`**: New error type for stream chunk validation failures in throw mode.

### 🔄 Changed
- **`zodToJsonSchema()` rewritten as a cycle-safe AST visitor**: now supports `ZodDiscriminatedUnion` (`oneOf` + `discriminator`), `ZodIntersection` (`allOf`), `ZodLazy` (recursive schemas resolve cycle points to open `{}`), `ZodTuple` (`prefixItems`), `ZodRecord`, `ZodNativeEnum`, `ZodDate`, `ZodBigInt`, `ZodNull`, `ZodAny`/`ZodUnknown`, `ZodNever`/`ZodNaN`, effects/pipeline/branded/readonly/catch/promise unwrapping, string formats (email/uri/uuid/regex patterns), numeric checks (int/multipleOf/exclusive bounds), and universal description propagation. Output for previously supported types is unchanged.
- **Build**: `pnpm build` now minifies and emits sourcemaps to keep the bundle under the 45KB quality gate (36KB minified).

### 🧪 Tests
- 89 new tests across 4 new suites (`streaming`, `ast-compat`, `universal`, `telemetry`) — 156 total, including backpressure, malformed-event dropping, recursion, and per-chunk latency coverage.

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
