import { afterAll, beforeAll, describe, expect, it } from "vitest";
import path from "node:path";
import { ApolloServer } from "@apollo/server";
import { typeDefs } from "../schemas.js";
import { resolvers } from "../resolvers.js";
import { getContentsClass } from "../../lib/utils/getContents.js";

/**
 * Integration tests for the `contents` and `content` queries — the GraphQL
 * surface identified as untested by the TK-3 audit. Storage-layer behavior is
 * covered by unit tests; these exercise the full Apollo pipeline: schema,
 * resolvers and the GraphQL error contract (extensions.code + sanitized
 * messages), including the error cases.
 *
 * The content queries are already implemented, so these tests are expected to
 * pass against the current code: they lock the existing contract (DDDD).
 */

/** Matches two or more leading absolute path segments, as printed by fs errors. */
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

const CONTENT_SELECTION = /* GraphQL */ `
	path
	rawMarkdown
	sections {
		ComponentName
		rawSection
		elements {
			... on FiveHeadingElement {
				heading {
					level
					text
				}
			}
			... on FiveParagraphElement {
				paragraph
			}
		}
	}
`;

type ContentDTO = {
	path: string;
	rawMarkdown: string;
	sections: { ComponentName: string; rawSection: string | null; elements: unknown[] }[];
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

function firstCodeOf(result: Awaited<ReturnType<typeof runQuery>>): unknown {
	return result.errors?.[0]?.extensions?.code;
}

beforeAll(async () => {
	await server.start();
});

afterAll(async () => {
	await server.stop();
});

describe("contents query — integration", () => {
	it("returns every markdown page under the content root", async () => {
		const result = await runQuery(/* GraphQL */ `
			query {
				contents {
					path
					rawMarkdown
				}
			}
		`);

		expect(
			result.errors,
			`contents must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const contents = (result.data as { contents: { path: string }[] }).contents;
		const returnedPaths = contents.map((content) => content.path);
		expect(returnedPaths).toEqual(expect.arrayContaining(["page.md", "about/page.md"]));
	});

	it("exposes every Content.path relative to CONTENT_PATH, never an absolute server path", async () => {
		const result = await runQuery(/* GraphQL */ `
			query {
				contents {
					path
					rawMarkdown
				}
			}
		`);

		expect(
			result.errors,
			`contents must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const contents = (result.data as { contents: { path: string }[] }).contents;
		for (const content of contents) {
			expect(path.isAbsolute(content.path), `Content.path must be relative: ${content.path}`).toBe(
				false,
			);
			expect(
				content.path,
				`Content.path must not contain CONTENT_PATH: ${content.path}`,
			).not.toContain(getContentsClass.CONTENT_PATH);
		}
	});
});

describe("content query — integration", () => {
	it("returns the parsed content of a known page with its sections", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "about") { ${CONTENT_SELECTION} } }`,
		);

		expect(
			result.errors,
			`content("about") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = (result.data as { content: ContentDTO }).content;
		expect(content.path).toBe("about/page.md");
		expect(content.rawMarkdown).toContain("# About Our Company");

		expect(content.sections.map((section) => section.ComponentName)).toEqual([
			"Hero",
			"Description",
		]);
		expect(content.sections[0].elements[0]).toEqual({
			heading: { level: 1, text: "About Our Company" },
		});
	});

	it("fails with NOT_FOUND for a missing page, naming it without leaking paths", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "missing-page") { ${CONTENT_SELECTION} } }`,
		);

		expect(result.errors, 'content("missing-page") must fail').toBeDefined();
		expect(firstCodeOf(result)).toBe("NOT_FOUND");

		const message = messagesOf(result).join(" ");
		expect(message).toContain("missing-page");
		expect(message, `error must not leak a filesystem path: ${message}`).not.toMatch(
			ABSOLUTE_PATH_PATTERN,
		);
	});

	it("fails with BAD_USER_INPUT for a path traversal attempt, without leaking paths", async () => {
		const result = await runQuery(
			/* GraphQL */ `query { content(path: "../../../../etc") { ${CONTENT_SELECTION} } }`,
		);

		expect(result.errors, "traversal input must fail").toBeDefined();
		expect(firstCodeOf(result)).toBe("BAD_USER_INPUT");

		for (const message of messagesOf(result)) {
			expect(message, `error must not leak a filesystem path: ${message}`).not.toMatch(
				ABSOLUTE_PATH_PATTERN,
			);
		}
	});
});
