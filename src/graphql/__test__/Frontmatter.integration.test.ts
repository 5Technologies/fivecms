import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { ApolloServer } from "@apollo/server";
import { typeDefs } from "../schemas";
import { resolvers } from "../resolvers";

/**
 * Integration tests for frontmatter serialization through the existing
 * `contents` / `content` queries (TK-12).
 *
 * These exercise the full pipeline — real schema, real resolvers, real gray-matter
 * parsing — and define the END-TO-END contract of `Content.frontmatter: JSON`:
 * what a client receives must be exactly the YAML mapping declared in the page,
 * with dates preserved as ISO 8601 strings.
 *
 * The rich fixture page is injected at the storage boundary (fs) only, so no test
 * artifact leaks into the real content directory; every other layer is untouched.
 *
 * They are RED against the current behavior: `scalar JSON` has no resolver, so the
 * whole gray-matter wrapper (`content`, `data`, `isEmpty`, `excerpt`) is serialized
 * instead of the frontmatter values, duplicating the raw markdown body and leaking
 * YAML dates as live Date objects. No scalar is implemented here.
 */

const FIXTURE_PATH = "frontmatter-fixture/page.md";

const FIXTURE_RAW_MARKDOWN = `---
title: "Frontmatter fixture"
draft: false
rank: 7
score: 2.5
emptyValue: null
tags:
  - alpha
  - 42
  - true
matrix:
  - [1, 2]
  - [3]
nested:
  author:
    name: Ada
    aliases:
      - A.
      - Ada L.
  counters:
    views: 1000
    ratio: 0.25
publishedAt: 2024-05-17
modifiedAt: 2024-05-17T09:30:00Z
numericLikeString: "042"
emptyArray: []
emptyObject: {}
---

--"Hero

# Fixture page

Body text of the frontmatter fixture.

"--
`;

/**
 * The exact mapping a client must receive for FIXTURE_RAW_MARKDOWN: the YAML values
 * round-tripped faithfully, YAML dates preserved as ISO 8601 strings.
 */
const EXPECTED_FIXTURE_FRONTMATTER = {
	title: "Frontmatter fixture",
	draft: false,
	rank: 7,
	score: 2.5,
	emptyValue: null,
	tags: ["alpha", 42, true],
	matrix: [[1, 2], [3]],
	nested: {
		author: { name: "Ada", aliases: ["A.", "Ada L."] },
		counters: { views: 1000, ratio: 0.25 },
	},
	publishedAt: "2024-05-17T00:00:00.000Z",
	modifiedAt: "2024-05-17T09:30:00.000Z",
	numericLikeString: "042",
	emptyArray: [],
	emptyObject: {},
};

const FRONTMATTER_SELECTION = /* GraphQL */ `
	path
	frontmatter
`;

type FrontmatterDTO = {
	path: string;
	frontmatter: Record<string, unknown> | null;
};

const server = new ApolloServer({ typeDefs, resolvers });

async function runQuery(query: string) {
	const response = await server.executeOperation({ query });
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	return response.body.singleResult;
}

function messagesOf(result: Awaited<ReturnType<typeof runQuery>>): string[] {
	return (result.errors ?? []).map((error) => error.message);
}

function frontmatterOf(
	result: Awaited<ReturnType<typeof runQuery>>,
): Record<string, unknown> | null {
	return (result.data as { content: FrontmatterDTO } | null)?.content?.frontmatter ?? null;
}

/**
 * Injects the fixture page at the storage boundary only: `readdirSync` additionally
 * lists it and `readFileSync` serves its raw markdown; every other read hits the
 * real content directory untouched.
 */
function mountFixtureInStorage(): void {
	const originalReadFileSync = fs.readFileSync;
	const originalReaddirSync = fs.readdirSync;

	vi.spyOn(fs, "readFileSync").mockImplementation(((target: unknown, ...rest: unknown[]) => {
		if (String(target).endsWith(FIXTURE_PATH)) return FIXTURE_RAW_MARKDOWN;
		return (originalReadFileSync as (...args: unknown[]) => unknown)(target, ...rest);
	}) as unknown as typeof fs.readFileSync);

	vi.spyOn(fs, "readdirSync").mockImplementation(((...args: unknown[]) => {
		const entries = (originalReaddirSync as (...a: unknown[]) => unknown)(...args);
		return [...(entries as string[]), FIXTURE_PATH];
	}) as unknown as typeof fs.readdirSync);
}

beforeAll(async () => {
	await server.start();
});

beforeEach(() => {
	mountFixtureInStorage();
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("content query — frontmatter must round-trip the YAML mapping faithfully", () => {
	it("returns exactly the declared frontmatter values for a rich page", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "frontmatter-fixture") { ${FRONTMATTER_SELECTION} } }`,
		);

		expect(
			result.errors,
			`content("frontmatter-fixture") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();
		expect(
			frontmatterOf(result),
			"frontmatter must be the parsed YAML mapping, faithfully",
		).toStrictEqual(EXPECTED_FIXTURE_FRONTMATTER);
	});

	it("never exposes the gray-matter wrapper nor duplicates the raw markdown body", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "frontmatter-fixture") { ${FRONTMATTER_SELECTION} } }`,
		);

		const frontmatter = frontmatterOf(result) as Record<string, unknown> | null;
		expect(frontmatter, "frontmatter must be present").not.toBeNull();

		for (const wrapperKey of [
			"content",
			"data",
			"orig",
			"matter",
			"isEmpty",
			"excerpt",
			"stringify",
			"language",
		]) {
			expect(
				Object.keys(frontmatter as Record<string, unknown>),
				`frontmatter must not expose the gray-matter wrapper key "${wrapperKey}"`,
			).not.toContain(wrapperKey);
		}

		const serialized = JSON.stringify(frontmatter);
		expect(
			serialized,
			"the frontmatter payload must not embed the raw markdown body",
		).not.toContain(`--"Hero`);
	});

	it("keeps YAML dates as ISO 8601 strings, not as live Date objects", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "frontmatter-fixture") { ${FRONTMATTER_SELECTION} } }`,
		);

		const frontmatter = frontmatterOf(result) as Record<string, unknown> | null;
		expect(frontmatter, "frontmatter must be present").not.toBeNull();

		expect(frontmatter?.publishedAt, "a YAML date must be serialized as a string").toBeTypeOf(
			"string",
		);
		expect(frontmatter?.modifiedAt, "a YAML datetime must be serialized as a string").toBeTypeOf(
			"string",
		);
		expect(frontmatter?.publishedAt).toBe("2024-05-17T00:00:00.000Z");
		expect(frontmatter?.modifiedAt).toBe("2024-05-17T09:30:00.000Z");
	});

	it("returns the plain YAML mapping for the existing about page", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "about") { ${FRONTMATTER_SELECTION} } }`,
		);

		expect(
			result.errors,
			`content("about") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();
		expect(
			frontmatterOf(result),
			"about page frontmatter must be exactly its YAML mapping",
		).toStrictEqual({
			title: "About Us",
			description: "Learn more about our company",
		});
	});
});

describe("contents query — every page must carry its faithful frontmatter mapping", () => {
	it("lists the fixture page with its exact frontmatter values", async () => {
		const result = await runQuery(/* GraphQL */ `query { contents { ${FRONTMATTER_SELECTION} } }`);

		expect(
			result.errors,
			`contents must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const contents = (result.data as { contents: FrontmatterDTO[] }).contents;
		const fixture = contents.find((content) => content.path === FIXTURE_PATH);
		expect(fixture, `contents must list ${FIXTURE_PATH}`).toBeDefined();
		expect(fixture?.frontmatter, "fixture frontmatter must round-trip faithfully").toStrictEqual(
			EXPECTED_FIXTURE_FRONTMATTER,
		);
	});

	it("exposes plain YAML mappings for the real pages, without wrapper keys", async () => {
		const result = await runQuery(/* GraphQL */ `query { contents { ${FRONTMATTER_SELECTION} } }`);

		expect(
			result.errors,
			`contents must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const contents = (result.data as { contents: FrontmatterDTO[] }).contents;
		const byPath = new Map(contents.map((content) => [content.path, content.frontmatter]));

		expect(byPath.get("about/page.md")).toStrictEqual({
			title: "About Us",
			description: "Learn more about our company",
		});
		expect(byPath.get("page.md")).toStrictEqual({
			title: "Home Page",
			description: "Welcome to our site",
		});
	});
});
