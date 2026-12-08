import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GetNavigation, getNavigation } from "../getNavigation.js";
import { NavigationError, NavigationErrorCode } from "../navigationError.js";

/**
 * Unit tests for the navigation storage layer: mapping, id generation,
 * name validation and the sanitized error contract. The end-to-end GraphQL
 * contract is covered by src/graphql/__test__/Nav.integration.test.ts.
 */

/** Matches two or more leading absolute path segments, as printed by fs errors. */
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

const NAV_SOURCE_DIR = path.join(import.meta.dirname, "..", "..", "..", "data", "nav");
const UNIT_FIXTURE = "unit-invalid-item";
const UNIT_FIXTURE_PATH = path.join(NAV_SOURCE_DIR, `${UNIT_FIXTURE}.yaml`);

afterAll(() => {
	fs.rmSync(UNIT_FIXTURE_PATH, { force: true });
});

describe("getNavigation — faithful mapping", () => {
	it("serves the committed header navigation in source order", () => {
		const items = getNavigation("header");

		expect(items.map((item) => item.title)).toEqual(["Home", "About", "Blog"]);
		expect(items.map((item) => item.slug)).toEqual(["/", "/about", "/blog"]);
		expect(items.map((item) => item.url)).toEqual(["/#home", "/#about", "/#blog"]);
		for (const item of items) {
			expect(item.children).toBeNull();
			expect(item.id).toBeTruthy();
			expect(typeof item.id).toBe("string");
		}
	});

	it("derives readable ids from slugs and falls back to the index for symbol-only slugs", () => {
		const items = getNavigation("header");

		expect(items[1].id).toBe("about");
		// The "/" slug has no identifier characters: the index fallback keeps the id non-empty.
		expect(items[0].id).toMatch(/^nav-item-0$/);
	});
});

describe("getNavigation — sanitized error contract", () => {
	const expectError = (run: () => unknown, code: NavigationErrorCode): string => {
		try {
			run();
		} catch (error) {
			expect(error).toBeInstanceOf(NavigationError);
			const navigationError = error as NavigationError;
			expect(navigationError.code).toBe(code);
			expect(navigationError.message).not.toMatch(ABSOLUTE_PATH_PATTERN);
			return navigationError.message;
		}
		throw new Error("Expected a NavigationError to be thrown.");
	};

	it("rejects unknown navigations with NOT_FOUND", () => {
		const message = expectError(
			() => getNavigation("does-not-exist"),
			NavigationErrorCode.NAVIGATION_NOT_FOUND,
		);
		expect(message).toContain("does-not-exist");
	});

	it.each(["../content/locales", "a/b", "..", "a\\b", "with space", "\x00nul"])(
		"rejects the unsafe name %j without echoing it",
		(name) => {
			const message = expectError(
				() => getNavigation(name),
				NavigationErrorCode.NAVIGATION_NOT_FOUND,
			);
			expect(message).not.toContain(name);
		},
	);

	it("reports unusable navigations without leaking parser output", () => {
		fs.writeFileSync(UNIT_FIXTURE_PATH, "- title: Missing slug and url\n", "utf-8");

		const message = expectError(
			() => GetNavigation.getNavigation(UNIT_FIXTURE),
			NavigationErrorCode.NAVIGATION_UNUSABLE,
		);
		expect(message).toContain(UNIT_FIXTURE);
		expect(message).toContain("unusable");
	});
});
