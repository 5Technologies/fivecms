import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getContent, getContents, getContentsClass } from "../getContents.js";
import { resolvers } from "../../../graphql/resolvers.js";

/**
 * RED reproduction tests for the three failures confirmed by the COL audit (TK-3):
 *
 * 1. `content(path:)` joins user input with no validation -> path traversal
 *    escapes `src/data/content`.
 * 2. The raw ENOENT error is propagated, leaking absolute server paths into
 *    the GraphQL error response.
 * 3. `Content.path` returns the absolute server path to the client instead of
 *    a path relative to CONTENT_PATH.
 *
 * These tests assert the SECURE expected behavior. They are expected to FAIL
 * against the current implementation and must turn GREEN once the fixes land.
 * No production code is modified here.
 */

const CONTENT_PATH = getContentsClass.CONTENT_PATH;

/** Matches two or more leading absolute path segments, as printed by fs ENOENT errors. */
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

function isInsideContentRoot(target: string): boolean {
	const rel = path.relative(CONTENT_PATH, path.resolve(target));
	return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Runs a content access with `fs.readFileSync` stubbed, then asserts that the
 * access was rejected and that no filesystem read escaped CONTENT_PATH.
 * A stubbed read returning content also proves the traversal would otherwise succeed.
 */
function expectRejectedTraversal(run: () => unknown): void {
	const readSpy = vi
		.spyOn(fs, "readFileSync")
		.mockImplementation(() => "# traversal probe payload");

	let threw = false;
	let result: unknown;
	try {
		result = run();
	} catch {
		threw = true;
	}

	const outsideRootCalls = readSpy.mock.calls.filter(
		([target]) => !isInsideContentRoot(String(target)),
	);
	readSpy.mockRestore();

	expect(threw, "traversal input must be rejected with an error").toBe(true);
	expect(
		outsideRootCalls,
		"no filesystem read may target a path outside CONTENT_PATH",
	).toHaveLength(0);
	expect(result, "no content may be returned for a traversal input").toBeUndefined();
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("finding 1 — path traversal outside CONTENT_PATH", () => {
	it("getContent should reject deep traversal input without touching the filesystem outside the content root", () => {
		expectRejectedTraversal(() => getContent("../../../../etc/passwd"));
	});

	it("Query.content should reject deep traversal input at the GraphQL resolver surface", () => {
		expectRejectedTraversal(() => resolvers.Query.content({}, { path: "../../../../etc" }));
	});
});

describe("finding 2 — absolute server path leaked in errors", () => {
	it("getContent should not expose an absolute filesystem path when the content file is missing", () => {
		let message = "";
		try {
			getContent("missing-page");
		} catch (error) {
			message = (error as Error).message;
		}

		expect(message, "a missing content file must still raise an error").not.toBe("");
		expect(message, "error must not leak the CONTENT_PATH").not.toContain(CONTENT_PATH);
		expect(message, "error message must not contain any absolute filesystem path").not.toMatch(
			ABSOLUTE_PATH_PATTERN,
		);
	});

	it("Query.content should not expose an absolute filesystem path in the GraphQL error", () => {
		let message = "";
		try {
			resolvers.Query.content({}, { path: "missing-page" });
		} catch (error) {
			message = (error as Error).message;
		}

		expect(message, "a missing content file must still raise an error").not.toBe("");
		expect(message, "error must not leak the CONTENT_PATH").not.toContain(CONTENT_PATH);
		expect(message, "error message must not contain any absolute filesystem path").not.toMatch(
			ABSOLUTE_PATH_PATTERN,
		);
	});
});

describe("finding 3 — Content.path returned to clients", () => {
	it("getContent should return a path relative to CONTENT_PATH, not an absolute server path", () => {
		const result = getContent("about");

		expect(result.path, "Content.path must be relative").not.toContain(CONTENT_PATH);
		expect(path.isAbsolute(result.path), "Content.path must not be absolute").toBe(false);
		expect(result.path).toContain("about");
	});

	it("getContents should return every Content.path relative to CONTENT_PATH", () => {
		const results = getContents();

		expect(results.length).toBeGreaterThan(0);
		for (const item of results) {
			expect(path.isAbsolute(item.path), `Content.path must not be absolute: ${item.path}`).toBe(
				false,
			);
			expect(item.path).not.toContain(CONTENT_PATH);
		}
	});
});
