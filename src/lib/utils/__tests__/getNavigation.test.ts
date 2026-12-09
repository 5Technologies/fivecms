import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { GetNavigation, getNavigation } from "../getNavigation.js";
import { NavigationError, NavigationErrorCode } from "../navigationError.js";

/**
 * Unit tests for the navigation storage layer: mapping, id generation,
 * name validation and the sanitized error contract. The end-to-end GraphQL
 * contract is covered by src/graphql/__tests__/nav.integration.test.ts.
 */

/** Matches two or more leading absolute path segments, as printed by fs errors. */
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

/** Matches raw filesystem error codes, which must never reach the sanitized message. */
const FS_ERROR_CODE_PATTERN = /EACCES|EPERM|ENOENT/;

const NAV_SOURCE_DIR = path.join(import.meta.dirname, "..", "..", "..", "data", "nav");
const UNIT_FIXTURES = ["unit-invalid-item", "unit-not-a-list", "unit-unreadable"] as const;

const unitFixturePath = (name: string): string => path.join(NAV_SOURCE_DIR, `${name}.yaml`);

/**
 * A `chmod 000` fixture yields EACCES only for non-root readers: root ignores
 * file permission bits. Runs as root skip the unreadable-source tests instead
 * of passing vacuously; CI (ubuntu runners, non-root) always executes them.
 */
const runningAsRoot = typeof process.getuid === "function" && process.getuid() === 0;

afterAll(() => {
	for (const fixture of UNIT_FIXTURES) fs.rmSync(unitFixturePath(fixture), { force: true });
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
		const invalidItem = "unit-invalid-item";
		fs.writeFileSync(unitFixturePath(invalidItem), "- title: Missing slug and url\n", "utf-8");

		const message = expectError(
			() => GetNavigation.getNavigation(invalidItem),
			NavigationErrorCode.NAVIGATION_UNUSABLE,
		);
		expect(message).toContain(invalidItem);
		expect(message).toContain("unusable");
	});

	// Characterization of nav.feature: "The navigation source is not a list of items" (Fix 4, TK-28).
	it("rejects a source that is not a list of items", () => {
		const notAList = "unit-not-a-list";
		fs.writeFileSync(unitFixturePath(notAList), "title: Acme\n", "utf-8");

		const message = expectError(
			() => GetNavigation.getNavigation(notAList),
			NavigationErrorCode.NAVIGATION_UNUSABLE,
		);
		expect(message).toContain(notAList);
		expect(message).toContain("unusable");
	});

	// Characterization of nav.feature: "The navigation source exists but cannot be read" (Fix 2, TK-28).
	it.skipIf(runningAsRoot)(
		"reports an unreadable source as unusable without leaking the filesystem error",
		() => {
			const unreadable = "unit-unreadable";
			fs.writeFileSync(
				unitFixturePath(unreadable),
				"- title: Acme\n  slug: /acme\n  url: /acme\n",
				"utf-8",
			);
			fs.chmodSync(unitFixturePath(unreadable), 0o000);

			try {
				const message = expectError(
					() => GetNavigation.getNavigation(unreadable),
					NavigationErrorCode.NAVIGATION_UNUSABLE,
				);
				expect(message).toContain(unreadable);
				expect(message).toContain("unusable");
				expect(message).not.toMatch(FS_ERROR_CODE_PATTERN);
			} finally {
				fs.chmodSync(unitFixturePath(unreadable), 0o600);
			}
		},
	);
});
