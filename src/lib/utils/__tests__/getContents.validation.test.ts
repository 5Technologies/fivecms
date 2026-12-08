import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { GraphQLError } from "graphql";
import { getContent, getContentsClass } from "../getContents.js";
import { ContentAccessError, ContentAccessErrorCode } from "../contentAccessError.js";
import { resolvers } from "../../../graphql/resolvers.js";

/**
 * Unit tests for the content path validation added in TK-5.
 *
 * CONTENT_PATH is pointed at a temporary fixture with a symlinked directory
 * escaping the content root, so symlink escapes are exercised on real files
 * without touching the repository content.
 */

let tmpRoot: string;
let contentRoot: string;

beforeAll(() => {
	tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-validation-")));
	contentRoot = path.join(tmpRoot, "content");

	fs.mkdirSync(path.join(contentRoot, "real"), { recursive: true });
	fs.mkdirSync(path.join(tmpRoot, "outside"));

	fs.writeFileSync(path.join(contentRoot, "page.md"), "# Root");
	fs.writeFileSync(path.join(contentRoot, "real", "page.md"), "# Real page");
	fs.writeFileSync(path.join(tmpRoot, "outside", "page.md"), "# Outside payload");

	fs.symlinkSync(path.join(tmpRoot, "outside"), path.join(contentRoot, "evil"));

	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(contentRoot);
});

afterAll(() => {
	vi.restoreAllMocks();
	if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function expectContentAccessError(
	run: () => unknown,
	code: ContentAccessErrorCode,
): ContentAccessError {
	try {
		run();
	} catch (error) {
		expect(error, "expected a ContentAccessError").toBeInstanceOf(ContentAccessError);
		expect((error as ContentAccessError).code).toBe(code);
		return error as ContentAccessError;
	}
	throw new Error("expected the call to throw, but it returned normally");
}

describe("resolveContentPath — rejected inputs", () => {
	it("rejects POSIX absolute paths", () => {
		expectContentAccessError(
			() => getContent(path.join(contentRoot, "real")),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
		expectContentAccessError(
			() => getContent("/etc/passwd"),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
	});

	it("rejects Windows absolute and UNC paths", () => {
		expectContentAccessError(
			() => getContent("C:\\Windows\\win.ini"),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
		expectContentAccessError(
			() => getContent("\\\\server\\share"),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
	});

	it("rejects traversal inputs, including mixed segments and encoded separators", () => {
		for (const payload of [
			"../outside",
			"real/../../outside",
			"..\\..\\outside",
			"a/../../outside",
		]) {
			expectContentAccessError(
				() => getContent(payload),
				ContentAccessErrorCode.INVALID_CONTENT_PATH,
			);
		}
	});

	it("rejects null bytes", () => {
		expectContentAccessError(
			() => getContent("real/page.md\0.png"),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
	});

	it("rejects symlinked directories escaping the content root", () => {
		const error = expectContentAccessError(
			() => getContent("evil"),
			ContentAccessErrorCode.INVALID_CONTENT_PATH,
		);
		expect(error.message.toLowerCase()).toContain("symlink");
	});

	it("never reads a symlinked escape from disk", () => {
		const readSpy = vi.spyOn(fs, "readFileSync");
		try {
			getContent("evil");
		} catch {
			// rejection asserted below
		}
		const outsideCalls = readSpy.mock.calls.filter(
			([target]) => !String(target).startsWith(contentRoot),
		);
		readSpy.mockRestore();
		expect(outsideCalls).toHaveLength(0);
	});
});

describe("resolveContentPath — accepted inputs", () => {
	it("reads the root page via '.' and empty input, exposing a relative path", () => {
		for (const input of [".", ""]) {
			const content = getContent(input);
			expect(content.path).toBe("page.md");
			expect(content.rawMarkdown).toBe("# Root");
		}
	});

	it("reads nested pages and exposes paths relative to CONTENT_PATH", () => {
		const content = getContent("real");
		expect(content.path).toBe("real/page.md");
		expect(path.isAbsolute(content.path)).toBe(false);
	});
});

describe("errors are client-safe", () => {
	it("missing content raises CONTENT_NOT_FOUND without leaking absolute paths", () => {
		const error = expectContentAccessError(
			() => getContent("nope"),
			ContentAccessErrorCode.CONTENT_NOT_FOUND,
		);
		expect(error.message).toContain("nope/page.md");
		expect(error.message).not.toContain(contentRoot);
		expect(error.message).not.toMatch(/(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/);
	});
});

describe("GraphQL surface", () => {
	it("Query.content maps invalid paths to a BAD_USER_INPUT GraphQLError", () => {
		try {
			resolvers.Query.content({}, { path: "../../../../etc" });
			expect.unreachable("the resolver must reject traversal input");
		} catch (error) {
			expect(error).toBeInstanceOf(GraphQLError);
			expect((error as GraphQLError).extensions.code).toBe("BAD_USER_INPUT");
			expect((error as GraphQLError).message).not.toMatch(/(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/);
		}
	});

	it("Query.content maps missing content to a NOT_FOUND GraphQLError", () => {
		try {
			resolvers.Query.content({}, { path: "nope" });
			expect.unreachable("the resolver must reject missing content");
		} catch (error) {
			expect(error).toBeInstanceOf(GraphQLError);
			expect((error as GraphQLError).extensions.code).toBe("NOT_FOUND");
		}
	});
});
