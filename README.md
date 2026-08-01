<p align="center">
  <img src="./assets/logo.jpg" alt="langgraph-zod logo" width="280" />
</p>

# ⚡ langgraph-zod

> **The runtime type system & structural API boundary layer for LangGraphJS agents.**

[![npm version](https://img.shields.io/npm/v/langgraph-zod.svg?style=flat-square&color=blue)](https://www.npmjs.com/package/langgraph-zod)
[![License: ISC](https://img.shields.io/badge/License-ISC-yellow.svg?style=flat-square)](https://opensource.org/licenses/ISC)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-blue?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![Bundle Size](https://img.shields.io/badge/bundle-25KB-green?style=flat-square)](https://bundlephobia.com/package/langgraph-zod)

---

## 🌟 Why langgraph-zod?

While TypeScript provides **compile-time safety**, LLMs operate in the untyped world of unstructured text and JSON strings. **`langgraph-zod`** bridges that gap by deriving production-ready runtime boundary schemas directly from your LangGraph state channel definitions.

```
                    ┌─────────────────────────────────┐
                    │      Incoming HTTP / REST Payload│
                    └────────────────┬────────────────┘
                                     │
                        ┌────────────▼────────────┐
                        │   inputSchema.parse()   │ (Validates & Coerces)
                        └────────────┬────────────┘
                                     │
                        ┌────────────▼────────────┐
                        │ LangGraph Execution Loop│
                        └────────────┬────────────┘
                                     │
                        ┌────────────▼────────────┐
                        │  outputSchema.parse()   │ (Strips Internal Keys)
                        └────────────┬────────────┘
                                     │
                    ┌────────────────▼────────────────┐
                    │     Clean Public REST API Output │
                    └─────────────────────────────────┘
```

---

## 🚀 Key Features

* 🛡️ **Boundary Validation (`createGraphSchemas`)**: Derives `inputSchema` (partial with optional required fields) and `outputSchema` (omitting internal scratchpads/keys) from state definitions.
* 📦 **Zod-Native Channel Reducers (`zodChannel`)**: Type-safe channel reducers for LangGraph `Annotation.Root` state (arrays, sums, latest value, custom accumulators).
* 🔄 **LLM Output Parsing & Self-Healing (`safeParseLLMOutput`)**: Extracts JSON from markdown blocks, validates against Zod schemas, and retries with repair functions.
* ⚡ **HTTP Framework Adapters**: Turn any LangGraph agent into a validated API endpoint for **Next.js App Router**, **Hono**, or **Express/Fastify** in 3 lines.
* 📋 **OpenAPI 3.1 & JSON Schema Generator**: Automatically output interactive OpenAPI specifications with `/invoke` and `/batch` endpoints.
* 📜 **Schema Registry & Breaking Change Diffing (`GraphSchemaRegistry`)**: Version your agent schemas and detect breaking API changes in CI before deployment.
* ⚙️ **Composable Middleware Pipeline**: Hook node-level logging, retries, and strict schema validation before and after node execution.

---

## 📦 Installation

```bash
# pnpm
pnpm add langgraph-zod zod @langchain/langgraph

# npm
npm install langgraph-zod zod @langchain/langgraph

# yarn
yarn add langgraph-zod zod @langchain/langgraph
```

---

## ⚡ Quickstart

### 1. Derive Boundary Schemas

```typescript
import { z } from "zod";
import { createGraphSchemas } from "langgraph-zod";

// Define your agent channels with Zod
const AgentChannels = {
  userQuery: z.string().describe("The primary prompt from the user"),
  chatHistory: z.array(z.string()).default([]),
  internalScratchpad: z.string().optional().describe("Internal agent thoughts"),
  retryCount: z.number().default(0),
};

// Derive runtime input, output, and full state boundary schemas
export const { inputSchema, outputSchema, stateSchema, validateInput } =
  createGraphSchemas(AgentChannels, {
    omitOutputKeys: ["internalScratchpad", "retryCount"],
    requiredInputKeys: ["userQuery"],
  });
```

### 2. Wrap your LangGraph Execution Loop

```typescript
import { createValidatedGraph } from "langgraph-zod";
import { myLangGraphAgent } from "./agent";

export const agentApi = createValidatedGraph(
  async (input) => {
    return await myLangGraphAgent.invoke(input);
  },
  {
    inputSchema,
    outputSchema,
    strict: true,
  }
);

const response = await agentApi.invoke({ userQuery: "Analyze revenue" });
// response.data contains validated query and chatHistory, with internalScratchpad stripped!
```

### 3. Expose as Next.js Route Handler

```typescript
// app/api/agent/route.ts
import { createNextRouteHandler } from "langgraph-zod/adapters";
import { agentApi } from "@/lib/agent";

export const { POST, GET } = createNextRouteHandler({ graph: agentApi });
```

---

## 🛠️ CLI Usage

```bash
# Export OpenAPI 3.1 Specification
npx langgraph-zod openapi ./src/schemas.ts --out openapi.json

# Check for breaking schema changes in CI
npx langgraph-zod diff ./schemas.v1.ts ./schemas.v2.ts
```

---

## 📜 License

ISC © 2026
