# 🚀 langgraph-zod: Handoff Execution Blueprint (v0.2.0+)

> **Handoff Document**: Designed for immediate execution by AI engineering agents (Kimi K3) or human core maintainers.
> **Objective**: Evolve `langgraph-zod` from a basic graph schema extractor into the definitive, framework-agnostic runtime validation & streaming boundary layer for TypeScript AI agents.

---

## 🎯 Strategic Priorities & Architectural Mandates

1. **Streaming First**: Support Server-Sent Events (SSE) and Vercel Data Streams (`graph.streamEvents()`).
2. **Zod v4 Resilience**: Abstract Zod internal AST inspection to guarantee forward compatibility with Zod v4.
3. **Multi-Framework Engine**: Decouple state boundary derivation from `@langchain/langgraph` so it works seamlessly with Vercel AI SDK, AutoGen TS, or standalone custom agents.
4. **Zero-Overhead Parsing**: Ensure streaming chunk validation introduces <1ms latency per chunk.

---

## 📋 Phase-by-Phase Handoff Plan

### Phase 1: Server-Sent Events (SSE) & Stream Validation (`src/streaming/`)

#### Objective
Enable HTTP adapters (Next.js, Hono, Express, Fastify) to stream real-time agent events while validating event payloads against Zod schemas on the fly.

#### Tasks to Execute
- [x] **1.1 Build Event Stream Parser (`src/streaming/sse-parser.ts`)**
  - Implement `createSSEStreamTransformer(eventSchemas: Record<string, z.ZodTypeAny>)`.
  - Validate event types (`on_chat_model_stream`, `on_tool_start`, `on_tool_end`, `on_chain_end`) before chunk emission.
- [x] **1.2 Extend HTTP Adapters for Streaming (`src/adapters/streaming.ts`)**
  - Add `createNextStreamHandler(graph, schemas)` using Next.js `TransformStream` / `ReadableStream`.
  - Add `createHonoStreamHandler(graph, schemas)` using Hono `streamSSE()`.
- [x] **1.3 Streaming Unit & Integration Tests (`src/__tests__/streaming.test.ts`)**
  - Test chunk validation, malformed event dropping, and backpressure handling.

---

### Phase 2: Zod v3 & v4 Robust AST Transformer (`src/openapi.ts`)

#### Objective
Eliminate direct dependency on unstable private Zod properties (`_def.typeName`, `_def.shape()`) to prevent breakage when upgrading to Zod v4.

#### Tasks to Execute
- [x] **2.1 Replace Custom AST Walker with Safe Converter**
  - Refactor `zodToJsonSchema()` in `src/openapi.ts` to use `zod-to-json-schema` library as a robust fallback or implement a safe AST visitor pattern checking `.constructor.name` and public Zod methods.
- [x] **2.2 Support Complex Zod Primitives**
  - Add support for `ZodDiscriminatedUnion`, `ZodIntersection`, `ZodLazy` (recursive schemas), `ZodRecord`, and `ZodTuple`.
- [x] **2.3 AST Compatibility Test Suite (`src/__tests__/ast-compat.test.ts`)**
  - Test deeply nested, recursive, and union schemas for JSON Schema generation.

---

### Phase 3: Framework-Agnostic Agent Wrapper (`src/agent-boundary.ts`)

#### Objective
Allow developers using Vercel AI SDK (`ai`), AutoGen TS, or custom async generators to use `createGraphSchemas` and boundary validation.

#### Tasks to Execute
- [x] **3.1 Create Universal Boundary Class (`AgentBoundary`)**
  ```typescript
  export class AgentBoundary<TInput extends z.ZodTypeAny, TOutput extends z.ZodTypeAny> {
    constructor(options: { inputSchema: TInput; outputSchema: TOutput });
    wrapAsyncFn(fn: Function): Function;
    wrapGenerator(generatorFn: AsyncGenerator): AsyncGenerator;
  }
  ```
- [x] **3.2 Vercel AI SDK Adapter (`src/adapters/vercel-ai.ts`)**
  - Helper to validate `tool()` calls and `streamText()` input/output parameters.
- [x] **3.3 Universal Boundary Test Suite (`src/__tests__/universal.test.ts`)**

---

### Phase 4: Production Observability & Telemetry (`src/telemetry/`)

#### Objective
Provide structured metrics and OpenTelemetry hooks for schema validation failures in production agent clusters.

#### Tasks to Execute
- [x] **4.1 OpenTelemetry Hook Integration (`src/telemetry/otel.ts`)**
  - Emit validation latency spans, failure rate counters, and error attributes (`validation.error_count`, `channel.failed_key`).
- [x] **4.2 Structured Logger Middleware Formatters**
  - Add Pino / Winston logger formatters for `SchemaValidationError`.

---

## 🛠️ Verification & Quality Gate Criteria

Before approving any pull request for v0.2.0+:
1. `pnpm typecheck` passes with 0 errors (`tsc --noEmit`).
2. All unit and integration tests pass (`pnpm test`).
3. Bundle size remains **under 45KB** (`pnpm build`).
4. Zero unhandled promise rejections on streaming backpressure.

---

## 📂 Key File Locations for Handoff

| Path | Responsibility |
|---|---|
| `src/schemas.ts` | Core schema map derivation engine |
| `src/validated-graph.ts` | Synchronous / Async execution boundary wrapper |
| `src/adapters/` | Framework adapters (Next.js, Hono, Express, Fastify) |
| `src/openapi.ts` | OpenAPI 3.1 & JSON Schema exporter |
| `src/llm-output.ts` | Self-healing LLM JSON extractor & repair engine |
| `src/__tests__/` | 67 existing test cases across 8 suites |
