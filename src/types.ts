// src/types.ts
// Core type definitions shared across all modules
import { z } from "zod";

// ---------------------------------------------------------------------------
// Schema Map & Derivation
// ---------------------------------------------------------------------------

/** A record mapping channel names to their Zod schemas */
export type SchemaMap = Record<string, z.ZodTypeAny>;

/** Options for deriving boundary schemas from a channel map */
export interface GraphSchemaOptions<TOutputKeys extends string = string> {
  /** Keys to omit from the public output schema (e.g. internal scratchpads) */
  omitOutputKeys?: TOutputKeys[];
  /** Keys that must be present in the input payload */
  requiredInputKeys?: string[];
  /** Transform functions applied after validation */
  transforms?: {
    input?: (data: Record<string, unknown>) => Record<string, unknown>;
    output?: (data: Record<string, unknown>) => Record<string, unknown>;
  };
  /** Enable Zod coercion on input fields (e.g. string → number) */
  coerce?: boolean;
  /** Arbitrary metadata attached to the schema set */
  metadata?: Record<string, unknown>;
  /** Optional human-readable description for this graph's API boundary */
  description?: string;
  /** Optional version tag */
  version?: string;
}

/** The result of createGraphSchemas() */
export interface DerivedSchemas<TShape extends SchemaMap = SchemaMap> {
  /** Full internal state schema (all channels, strict types) */
  stateSchema: z.ZodObject<TShape>;
  /** Input schema for graph.invoke() payloads */
  inputSchema: z.ZodTypeAny;
  /** Public-facing output schema (internal channels stripped) */
  outputSchema: z.ZodTypeAny;
  /** Extracted metadata about the schema set */
  metadata: SchemaMetadata;
  /** Validate an input payload and return a structured result */
  validateInput: (data: unknown) => ValidationResult;
  /** Validate an output payload and return a structured result */
  validateOutput: (data: unknown) => ValidationResult;
  /** Convert schemas to JSON Schema format */
  toJsonSchema: () => {
    input: Record<string, unknown>;
    output: Record<string, unknown>;
    state: Record<string, unknown>;
  };
}

/** Metadata extracted from a schema derivation */
export interface SchemaMetadata {
  channelCount: number;
  requiredInputKeys: string[];
  omittedOutputKeys: string[];
  channelDescriptions: Record<string, string | undefined>;
  channelDefaults: Record<string, unknown>;
  version?: string;
  description?: string;
  customMetadata?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** Structured validation result */
export interface ValidationResult<T = unknown> {
  success: boolean;
  data?: T;
  errors?: ValidationErrorDetail[];
}

/** A single validation error with path and diagnostic info */
export interface ValidationErrorDetail {
  path: (string | number)[];
  message: string;
  code: string;
  expected?: string;
  received?: string;
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

/** Configuration for a Zod-native graph channel */
export interface ChannelConfig<T = unknown> {
  schema: z.ZodType<T>;
  reducer?: (current: T, update: T) => T;
  default?: () => T;
  description?: string;
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

/** Context passed to middleware functions during node execution */
export interface MiddlewareContext {
  nodeName: string;
  direction: "pre" | "post";
  state: Record<string, unknown>;
  timestamp: number;
  metadata?: Record<string, unknown>;
}

/** A middleware function that wraps node execution */
export type MiddlewareFn = (
  ctx: MiddlewareContext,
  next: () => Promise<Record<string, unknown>>
) => Promise<Record<string, unknown>>;

/** Configuration for a middleware pipeline */
export interface MiddlewareConfig {
  /** Middleware to run before node execution */
  pre?: MiddlewareFn[];
  /** Middleware to run after node execution */
  post?: MiddlewareFn[];
  /** Per-node middleware overrides */
  nodeOverrides?: Record<
    string,
    { pre?: MiddlewareFn[]; post?: MiddlewareFn[] }
  >;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** An entry in the schema registry */
export interface RegistryEntry {
  name: string;
  version: string;
  schemas: DerivedSchemas;
  createdAt: Date;
  tags?: string[];
  description?: string;
}

/** Diff result between two schema versions */
export interface SchemaDiff {
  addedKeys: string[];
  removedKeys: string[];
  changedKeys: string[];
  isBreaking: boolean;
  summary: string;
}

// ---------------------------------------------------------------------------
// OpenAPI
// ---------------------------------------------------------------------------

/** Configuration for OpenAPI spec generation */
export interface OpenAPIConfig {
  title: string;
  version: string;
  description?: string;
  serverUrl?: string;
  basePath?: string;
  tags?: string[];
  contact?: { name?: string; email?: string; url?: string };
}

// ---------------------------------------------------------------------------
// LLM Output Parsing
// ---------------------------------------------------------------------------

/** Options for parsing raw LLM output */
export interface LLMParseOptions<T = unknown> {
  /** Max retry attempts (default: 0) */
  retries?: number;
  /** Try to extract JSON from markdown code blocks, etc. (default: true) */
  extractJson?: boolean;
  /** Called on each failed parse attempt */
  onError?: (error: Error, attempt: number) => void;
  /** Custom repair function that receives the raw text and error, returns fixed text */
  repair?: (raw: string, error: Error) => string | Promise<string>;
  /** Fallback value if all parse attempts fail */
  fallback?: T;
}

/** Result from LLM output parsing */
export interface LLMParseResult<T = unknown> {
  success: boolean;
  data?: T;
  raw: string;
  attempts: number;
  errors: Array<{ attempt: number; error: string }>;
}
