// src/zod-ast.ts
// Safe Zod AST introspection layer (Zod v3 & v4 forward-compatible).
//
// Every access to Zod internals in this library flows through this module.
// Type resolution order:
//   1. `_def.typeName`            — Zod v3 canonical discriminator
//   2. `constructor.name`         — public class identity (v3 & v4 "classic")
//   3. `_def.type` / `_zod.def.type` — Zod v4 lowercase discriminator
//
// If Zod changes its internals again, only this file needs updating.

/** Maps Zod v4 lowercase `_def.type` discriminators to classic v3 type names. */
export const V4_TYPE_NAME_MAP: Record<string, string> = {
  string: "ZodString",
  number: "ZodNumber",
  bigint: "ZodBigInt",
  boolean: "ZodBoolean",
  date: "ZodDate",
  symbol: "ZodSymbol",
  undefined: "ZodUndefined",
  null: "ZodNull",
  any: "ZodAny",
  unknown: "ZodUnknown",
  never: "ZodNever",
  void: "ZodVoid",
  array: "ZodArray",
  object: "ZodObject",
  union: "ZodUnion",
  intersection: "ZodIntersection",
  tuple: "ZodTuple",
  record: "ZodRecord",
  map: "ZodMap",
  set: "ZodSet",
  enum: "ZodEnum",
  literal: "ZodLiteral",
  nullable: "ZodNullable",
  optional: "ZodOptional",
  default: "ZodDefault",
  nonoptional: "ZodNonOptional",
  lazy: "ZodLazy",
  promise: "ZodPromise",
  effects: "ZodEffects",
  pipe: "ZodPipeline",
  transform: "ZodEffects",
  readonly: "ZodReadonly",
  nan: "ZodNaN",
  branded: "ZodBranded",
  catch: "ZodCatch",
  custom: "ZodCustom",
  function: "ZodFunction",
  template_literal: "ZodTemplateLiteral",
};

/**
 * Safely read a schema's internal definition object.
 * Supports Zod v3 (`_def`) and Zod v4 (`_zod.def`, with `_def` alias).
 */
export function getZodDef(schema: unknown): Record<string, any> {
  if (!schema || typeof schema !== "object") return {};
  const s = schema as { _def?: Record<string, any>; _zod?: { def?: Record<string, any> } };
  return s._def ?? s._zod?.def ?? {};
}

/** Constructor names that carry no type information (base classes / minified). */
const NON_SPECIFIC_CTOR_NAMES = new Set([
  "ZodType",
  "ZodSchema",
  "ZodBase",
  "Object",
  "",
]);

/**
 * Resolve the classic ("ZodString"-style) type name for any Zod schema
 * without hard-relying on unstable private fields.
 *
 * Returns `undefined` when the value is not a recognizable Zod schema.
 */
export function resolveZodTypeName(schema: unknown): string | undefined {
  if (!schema || typeof schema !== "object") return undefined;

  // 1. Zod v3 canonical discriminator
  const def = getZodDef(schema);
  if (typeof def.typeName === "string" && def.typeName.length > 0) {
    return def.typeName;
  }

  // 2. Public class identity (survives v3 → v4, but not minification)
  const ctorName = (schema as { constructor?: { name?: string } }).constructor?.name;
  if (ctorName && ctorName.startsWith("Zod") && !NON_SPECIFIC_CTOR_NAMES.has(ctorName)) {
    return ctorName;
  }

  // 3. Zod v4 lowercase discriminator
  if (typeof def.type === "string" && def.type.length > 0) {
    return V4_TYPE_NAME_MAP[def.type] ?? def.type;
  }

  return undefined;
}

/**
 * Read an object's shape across versions:
 * v3 stores `shape` as a factory function on `_def`, v4 as a plain object.
 */
export function getObjectShape(schema: unknown): Record<string, unknown> {
  const def = getZodDef(schema);
  if (typeof def.shape === "function") return def.shape();
  if (def.shape && typeof def.shape === "object") return def.shape;
  const s = schema as { shape?: Record<string, unknown> };
  if (s.shape && typeof s.shape === "object") return s.shape;
  return {};
}

/** Read a ZodDefault value: v3 stores a thunk, v4 may store the raw value. */
export function getDefaultValue(def: Record<string, any>): unknown {
  const dv = def.defaultValue;
  return typeof dv === "function" ? dv() : dv;
}

/** Read enum values: v3 `_def.values` array, v4 `_def.entries` object. */
export function getEnumValues(def: Record<string, any>): unknown[] {
  if (Array.isArray(def.values)) return def.values;
  if (def.entries && typeof def.entries === "object") return Object.values(def.entries);
  if (def.values && typeof def.values === "object") return Object.values(def.values);
  return [];
}

/** Unwrap the inner schema of a wrapper type (optional/nullable/default/etc). */
export function getInnerType(def: Record<string, any>): unknown {
  const cand = def.innerType ?? def.schema ?? def.in ?? def.type;
  // Zod v4 stores lowercase discriminator strings in `def.type` — never
  // confuse those with an inner schema object.
  return cand !== null && typeof cand === "object" ? cand : undefined;
}

/** A normalized validation check (v3 `{ kind, value }` / v4 `_zod.def` shapes). */
export interface NormalizedCheck {
  kind: string;
  value?: number;
  inclusive?: boolean;
  pattern?: string;
  format?: string;
}

/**
 * Normalize a schema's `checks` array across Zod versions.
 * v3 entries look like `{ kind: "min", value: 2 }`;
 * v4 entries wrap definitions in `{ _zod: { def: { check: "min_length", minimum: 2 } } }`.
 */
export function getNormalizedChecks(def: Record<string, any>): NormalizedCheck[] {
  const raw = Array.isArray(def.checks) ? def.checks : [];
  const out: NormalizedCheck[] = [];

  for (const c of raw) {
    if (!c || typeof c !== "object") continue;

    // Zod v3 shape
    if (typeof c.kind === "string") {
      out.push({
        kind: c.kind,
        value: typeof c.value === "number" ? c.value : undefined,
        inclusive: typeof c.inclusive === "boolean" ? c.inclusive : undefined,
        pattern: c.regex instanceof RegExp ? c.regex.source : undefined,
      });
      continue;
    }

    // Zod v4 shape (best-effort)
    const v4def = (c as { _zod?: { def?: Record<string, any> } })._zod?.def;
    if (!v4def || typeof v4def.check !== "string") continue;

    switch (v4def.check) {
      case "min_length":
        out.push({ kind: "min", value: v4def.minimum });
        break;
      case "max_length":
        out.push({ kind: "max", value: v4def.maximum });
        break;
      case "length":
        out.push({ kind: "length", value: v4def.length ?? v4def.minimum });
        break;
      case "greater_than":
        out.push({ kind: "min", value: v4def.value, inclusive: v4def.inclusive });
        break;
      case "less_than":
        out.push({ kind: "max", value: v4def.value, inclusive: v4def.inclusive });
        break;
      case "multiple_of":
        out.push({ kind: "multipleOf", value: v4def.value });
        break;
      case "number_format":
        if (v4def.format === "safeint" || v4def.format === "int32" || v4def.format === "uint32") {
          out.push({ kind: "int" });
        }
        break;
      case "string_format":
        out.push({ kind: v4def.format, format: v4def.format, pattern: v4def.pattern });
        break;
      default:
        break;
    }
  }

  return out;
}
