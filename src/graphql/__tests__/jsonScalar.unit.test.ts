import { describe, expect, it } from "vitest";
import { ApolloServer } from "@apollo/server";
import { typeDefs } from "../schemas.js";
import { jsonScalar } from "../scalars/jsonScalar.js";

/**
 * Unit tests for the `JSON` scalar contract declared in content.graphql (TK-12).
 *
 * These tests isolate ONE mechanism: how a value handed to the `Content.frontmatter`
 * field is serialized through the `scalar JSON` declaration. The content storage is
 * replaced by a fixture resolver, so nothing below depends on the filesystem.
 *
 * The expected behavior of a REAL JSON scalar:
 * - JSON-safe values (strings, numbers, booleans, null, arrays, nested objects)
 *   round-trip unchanged;
 * - `Date` values are serialized as ISO 8601 strings, never leaked as live objects;
 * - non-serializable values (BigInt, NaN, Infinity, functions, circular references)
 *   are rejected with a clean GraphQL error: no corrupt value reaches the client.
 *
 * They are RED against the current behavior: `scalar JSON` has no resolver, so
 * graphql-js falls back to identity serialization — Dates leak as objects, and
 * BigInt/NaN/Infinity/functions/circular values pass through silently, to be
 * mangled or to crash the HTTP transport. No scalar is implemented here.
 */

const FRONTMATTER_SELECTION = /* GraphQL */ `
	query {
		content(path: "scalar-probe") {
			frontmatter
		}
	}
`;

/** ISO 8601 UTC instant, as produced by Date#toISOString. */
const ISO_8601_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Executes the frontmatter selection with `value` as the field payload, against the
 * real project schema. Returns the GraphQL result (data + errors) as observed by a client.
 */
async function serializeThroughSchema(value: unknown) {
	const server = new ApolloServer({
		typeDefs,
		resolvers: {
			JSON: jsonScalar,
			Query: {
				content: () => ({ frontmatter: value }),
			},
		},
	});

	await server.start();
	try {
		const response = await server.executeOperation({ query: FRONTMATTER_SELECTION });
		if (response.body.kind !== "single") {
			throw new Error("Expected a single GraphQL result.");
		}
		return response.body.singleResult;
	} finally {
		await server.stop();
	}
}

function frontmatterOf(result: Awaited<ReturnType<typeof serializeThroughSchema>>): unknown {
	return (result.data as { content: { frontmatter: unknown } } | null)?.content.frontmatter;
}

function errorsOf(result: Awaited<ReturnType<typeof serializeThroughSchema>>): string[] {
	return (result.errors ?? []).map(
		(error) => `${error.message} / ${String(error.extensions?.code)}`,
	);
}

/** Asserts the rejection contract: a real error is reported and no corrupt value leaks. */
function expectCleanRejection(
	result: Awaited<ReturnType<typeof serializeThroughSchema>>,
	label: string,
): void {
	const errors = result.errors ?? [];
	expect(
		errors.length,
		`${label}: must be rejected with at least one GraphQL error, got: ${errorsOf(result).join("; ") || "none"}`,
	).toBeGreaterThan(0);
	expect(
		errors[0].extensions?.code,
		`${label}: the error must carry a stable extensions.code`,
	).toBeTruthy();
	expect(
		frontmatterOf(result),
		`${label}: the non-serializable value must not reach the client`,
	).toBeNull();
}

describe("JSON scalar contract — faithful round-trip of JSON-safe values", () => {
	it("returns strings, numbers, booleans and null unchanged", async () => {
		const value = {
			title: "Hello",
			rank: 7,
			score: 2.5,
			negative: -1,
			draft: false,
			published: true,
			emptyValue: null,
		};

		const result = await serializeThroughSchema(value);

		expect(
			result.errors,
			`scalar probe must not fail: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatterOf(result)).toStrictEqual(value);
	});

	it("returns arrays and nested objects with the same shape and values", async () => {
		const value = {
			tags: ["alpha", 42, true],
			matrix: [[1, 2], [3]],
			nested: {
				author: { name: "Ada", aliases: ["A.", "Ada L."] },
				counters: { views: 1000, ratio: 0.25 },
			},
			emptyArray: [],
			emptyObject: {},
		};

		const result = await serializeThroughSchema(value);

		expect(
			result.errors,
			`scalar probe must not fail: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatterOf(result)).toStrictEqual(value);
	});

	it("returns a top-level null frontmatter as null without errors", async () => {
		const result = await serializeThroughSchema(null);

		expect(
			result.errors,
			`null frontmatter must not fail: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatterOf(result)).toBeNull();
	});

	it("preserves numeric-looking strings as strings", async () => {
		const value = { numericLikeString: "042" };

		const result = await serializeThroughSchema(value);

		expect(
			result.errors,
			`scalar probe must not fail: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatterOf(result)).toStrictEqual({ numericLikeString: "042" });
	});
});

describe("JSON scalar contract — dates are serialized as ISO 8601 strings", () => {
	it("serializes a Date value as its ISO 8601 string, not as a live Date object", async () => {
		const value = { modifiedAt: new Date("2024-05-17T09:30:00.000Z") };

		const result = await serializeThroughSchema(value);
		const frontmatter = frontmatterOf(result) as { modifiedAt?: unknown } | null;

		expect(
			result.errors,
			`a Date value must serialize cleanly: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatter?.modifiedAt, "a Date must come back as a string").toBeTypeOf("string");
		expect(
			String(frontmatter?.modifiedAt),
			"the string must be the ISO 8601 form of the date",
		).toBe("2024-05-17T09:30:00.000Z");
		expect(String(frontmatter?.modifiedAt)).toMatch(ISO_8601_PATTERN);
	});

	it("serializes Dates nested in objects and arrays as ISO 8601 strings", async () => {
		const value = {
			window: {
				from: new Date("2024-01-01T00:00:00.000Z"),
				to: new Date("2024-12-31T23:59:59.000Z"),
			},
			history: [new Date("2023-06-15T12:00:00.000Z")],
		};

		const result = await serializeThroughSchema(value);
		const frontmatter = frontmatterOf(result) as {
			window?: Record<string, unknown>;
			history?: unknown[];
		} | null;

		expect(
			result.errors,
			`nested Date values must serialize cleanly: ${errorsOf(result).join("; ")}`,
		).toBeUndefined();
		expect(frontmatter?.window?.from, "nested Date must come back as a string").toBeTypeOf(
			"string",
		);
		expect(String(frontmatter?.window?.from)).toMatch(ISO_8601_PATTERN);
		expect(String(frontmatter?.window?.to)).toMatch(ISO_8601_PATTERN);
		expect(
			typeof frontmatter?.history?.[0],
			"Date inside an array must come back as a string",
		).toBe("string");
	});
});

describe("JSON scalar contract — non-serializable values are rejected cleanly", () => {
	it("rejects BigInt instead of leaking it to the transport", async () => {
		const result = await serializeThroughSchema({ big: BigInt(10) });
		expectCleanRejection(result, "BigInt");
	});

	it("rejects NaN instead of silently corrupting it to null", async () => {
		const result = await serializeThroughSchema({ bad: Number.NaN });
		expectCleanRejection(result, "NaN");
	});

	it("rejects Infinity instead of silently corrupting it to null", async () => {
		const result = await serializeThroughSchema({ bad: Number.POSITIVE_INFINITY });
		expectCleanRejection(result, "Infinity");
	});

	it("rejects function values instead of dropping them silently", async () => {
		const result = await serializeThroughSchema({ callback: () => "never" });
		expectCleanRejection(result, "function");
	});

	it("rejects circular references instead of leaking an unserializable payload", async () => {
		const circular: Record<string, unknown> = { name: "loop" };
		circular.self = circular;

		const result = await serializeThroughSchema(circular);
		expectCleanRejection(result, "circular reference");
	});
});
