import { GraphQLError, GraphQLScalarType, Kind } from "graphql";
import type { ValueNode } from "graphql";

/**
 * Dedicated module for the `scalar JSON` declared in content.graphql (TK-12/TK-13).
 *
 * Contract (pinned by the TK-12 test suite):
 * - JSON-safe values (strings, finite numbers, booleans, null, arrays, plain
 *   objects) round-trip unchanged, at any nesting depth;
 * - `Date` values are serialized as ISO 8601 strings, never leaked live;
 * - values that JSON cannot represent (BigInt, NaN, Infinity, functions,
 *   symbols, buffers, circular references) are rejected with a clean
 *   {@link GraphQLError} carrying a stable `extensions.code`, so the corrupt
 *   value never reaches the client (the field resolves to `null`).
 */

/** Stable machine-readable code reported on every JSON rejection. */
export const JSON_SCALAR_ERROR_CODE = "INVALID_JSON_VALUE";

/** A JSON object payload: keys map to arbitrary (still unvalidated) values. */
type JSONRecord = { [key: string]: unknown };

/**
 * Builds the single client-facing rejection of this scalar. The message names
 * the offending location and reason; the path never contains secrets — only
 * field paths relative to the queried value.
 */
function rejection(location: string, reason: string): GraphQLError {
  return new GraphQLError(`JSON cannot represent ${location}: ${reason}.`, {
    extensions: { code: JSON_SCALAR_ERROR_CODE },
  });
}

/** Converts a `Date` to its ISO 8601 form, rejecting instants JSON cannot express. */
function dateToIsoString(value: Date, location: string): string {
  try {
    return value.toISOString();
  } catch {
    throw rejection(location, "the Date value is invalid and has no ISO 8601 representation");
  }
}

/** Validates that a JS number is representable in JSON (finite). */
function requireFiniteNumber(value: number, location: string): number {
  if (!Number.isFinite(value)) {
    throw rejection(location, `"${String(value)}" is not a finite number`);
  }
  return value;
}

/**
 * Recursively validates and normalizes a runtime value into a JSON-safe one.
 * `ancestors` tracks the current branch only (deleted on the way out), so
 * legitimate shared references are accepted while true cycles are rejected.
 */
function toJsonSafeValue(value: unknown, location: string, ancestors: Set<object>): unknown {
  if (value === null) return null;

  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return requireFiniteNumber(value, location);
    case "bigint":
      throw rejection(location, "BigInt values are not JSON-serializable");
    case "function":
      throw rejection(location, "function values are not JSON-serializable");
    case "symbol":
    case "undefined":
      throw rejection(location, `"${typeof value}" values are not JSON-serializable`);
    default:
      if (typeof value !== "object") {
        throw rejection(location, `"${typeof value}" values are not JSON-serializable`);
      }
      return normalizeObject(value, location, ancestors);
  }
}

/** Normalizes arrays, `Date`s and plain objects; rejects binary and cyclic payloads. */
function normalizeObject(value: object, location: string, ancestors: Set<object>): unknown {
  if (value instanceof Date) return dateToIsoString(value, location);

  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
    throw rejection(location, "binary values are not JSON-serializable");
  }

  if (ancestors.has(value)) {
    throw rejection(location, "circular references are not JSON-serializable");
  }
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item, index) => toJsonSafeValue(item, `${location}[${index}]`, ancestors));
    }

    const source = value as JSONRecord;
    const normalized: JSONRecord = {};
    for (const key of Object.keys(source)) {
      normalized[key] = toJsonSafeValue(source[key], `${location}.${key}`, ancestors);
    }
    return normalized;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Converts a GraphQL literal AST into a runtime value, then validates it with
 * the same walker used for serialized values. Enum and variable nodes are
 * rejected: they have no JSON meaning at this position.
 */
function literalToValue(node: ValueNode, location: string): unknown {
  switch (node.kind) {
    case Kind.NULL:
      return null;
    case Kind.INT:
    case Kind.FLOAT:
      return Number(node.value);
    case Kind.STRING:
    case Kind.BOOLEAN:
      return node.value;
    case Kind.LIST:
      return node.values.map((item, index) => literalToValue(item, `${location}[${index}]`));
    case Kind.OBJECT: {
      const fields: JSONRecord = {};
      for (const field of node.fields) {
        fields[field.name.value] = literalToValue(field.value, `${location}.${field.name.value}`);
      }
      return fields;
    }
    case Kind.VARIABLE:
      throw rejection(location, `the variable "$${node.name.value}" cannot be used inside a JSON literal`);
    case Kind.ENUM:
      throw rejection(location, `the enum value "${node.value}" is not a JSON value`);
  }
}

/** The project-wide `JSON` scalar, to be wired into the Apollo schema composition. */
export const jsonScalar = new GraphQLScalarType({
  name: "JSON",
  description:
    "Any JSON-safe value. Frontmatter mappings round-trip faithfully; Date values are serialized as ISO 8601 strings. Values JSON cannot represent (BigInt, NaN, Infinity, functions, binary data, circular references) are rejected with an INVALID_JSON_VALUE error.",
  serialize: (value: unknown) => toJsonSafeValue(value, "the serialized value", new Set<object>()),
  parseValue: (value: unknown) => toJsonSafeValue(value, "the input value", new Set<object>()),
  parseLiteral: (node: ValueNode) => literalToValue(node, "the input literal"),
});
