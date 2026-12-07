import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ApolloServer } from "@apollo/server";
import { typeDefs } from "../schemas";
import { resolvers } from "../resolvers";

/**
 * RED integration tests for the `nav` query, derived from features/nav.feature (TK-8).
 *
 * An Apollo server is instantiated in-process and queried through
 * `executeOperation`: no HTTP listener, no extra client dependency.
 *
 * No `nav` resolver exists yet, so every scenario below is expected to FAIL
 * (the schema declares `nav(name:)` but the resolver map does not implement
 * it, so execution yields "Cannot return null for non-nullable field
 * Query.nav." instead of the specified contract). These tests must turn
 * GREEN once the resolver lands; production code is NOT modified here.
 *
 * Contract asserted (from the .feature decisions):
 * - items are served faithfully, in source order, with id/title/slug/url;
 * - `children` carries nested items; an item without children has none;
 * - an empty source list yields an empty navigation (not an error);
 * - an unknown navigation name fails with NOT_FOUND naming the navigation;
 * - a missing source file fails with NOT_FOUND;
 * - an invalid YAML source fails cleanly, stating the navigation is unusable;
 * - no error ever leaks a filesystem path or raw parser output.
 */

/** Navigation YAML sources live next to the committed header.yaml fixture. */
const NAV_SOURCE_DIR = path.join(import.meta.dirname, "..", "..", "data", "nav");

/** Matches two or more leading absolute path segments, as printed by fs errors. */
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

const NAV_ITEM_FIELDS = /* GraphQL */ `
	id
	title
	slug
	url
`;

const navOperation = (name: string) => /* GraphQL */ `
	query {
		nav(name: "${name}") {
			${NAV_ITEM_FIELDS}
			children {
				${NAV_ITEM_FIELDS}
				children {
					${NAV_ITEM_FIELDS}
				}
			}
		}
	}
`;

type NavItem = {
	id: string;
	title: string;
	slug: string;
	url: string;
	children: NavItem[] | null;
};

const server = new ApolloServer({ typeDefs, resolvers });

/** Executes a nav query in-process and returns the single GraphQL result. */
async function queryNav(name: string) {
	const response = await server.executeOperation({ query: navOperation(name) });
	if (response.body.kind !== "single") {
		throw new Error(`Expected a single GraphQL result for navigation "${name}".`);
	}
	return response.body.singleResult;
}

function itemsOf(result: Awaited<ReturnType<typeof queryNav>>): NavItem[] {
	return ((result.data as { nav?: NavItem[] } | null)?.nav ?? []) as NavItem[];
}

function messagesOf(result: Awaited<ReturnType<typeof queryNav>>): string[] {
	return (result.errors ?? []).map((error) => error.message);
}

function codesOf(result: Awaited<ReturnType<typeof queryNav>>): unknown[] {
	return (result.errors ?? []).map((error) => error.extensions?.code);
}

function writeNavSource(name: string, yaml: string): void {
	fs.writeFileSync(path.join(NAV_SOURCE_DIR, `${name}.yaml`), yaml, "utf-8");
}

function removeNavSource(name: string): void {
	fs.rmSync(path.join(NAV_SOURCE_DIR, `${name}.yaml`), { force: true });
}

/** Fixtures declared by the .feature "Given" steps, cleaned up afterwards. */
const FOOTER_YAML = `- title: Legal
  slug: /legal
  url: /legal
  children:
    - title: Terms
      slug: /legal/terms
      url: /legal/terms
    - title: Privacy
      slug: /legal/privacy
      url: /legal/privacy
`;

const BROKEN_YAML = `- title: Acme
  slug: [unclosed
`;

const FIXTURE_NAMES = ["footer", "blank", "partners"] as const;

beforeAll(() => {
	writeNavSource("footer", FOOTER_YAML);
	writeNavSource("blank", "[]\n");
	writeNavSource("partners", BROKEN_YAML);
});

afterAll(async () => {
	for (const name of FIXTURE_NAMES) removeNavSource(name);
	await server.stop();
});

describe("nav — a known navigation returns its items, faithful to its source", () => {
	it("serves the header navigation with its 3 items in source order", async () => {
		const result = await queryNav("header");

		expect(
			result.errors,
			`nav("header") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const items = itemsOf(result);
		expect(items.map((item) => item.title)).toEqual(["Home", "About", "Blog"]);
		expect(items.map((item) => item.slug)).toEqual(["/", "/about", "/blog"]);
		expect(items.map((item) => item.url)).toEqual(["/#home", "/#about", "/#blog"]);
	});

	it("gives every header item a non-empty id, title, slug and url", async () => {
		const result = await queryNav("header");

		expect(
			result.errors,
			`nav("header") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const items = itemsOf(result);
		expect(items.length).toBeGreaterThan(0);
		for (const item of items) {
			for (const field of ["id", "title", "slug", "url"] as const) {
				expect(item[field], `item "${item.title}" must have a non-empty ${field}`).toBeTruthy();
				expect(typeof item[field], `${field} must be a string`).toBe("string");
			}
		}
	});

	it("returns no children for simple header items", async () => {
		const result = await queryNav("header");

		expect(
			result.errors,
			`nav("header") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		for (const item of itemsOf(result)) {
			expect(item.children ?? [], `item "${item.title}" must have no children`).toHaveLength(0);
		}
	});

	it("returns nested children for the footer navigation", async () => {
		const result = await queryNav("footer");

		expect(
			result.errors,
			`nav("footer") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const items = itemsOf(result);
		expect(items).toHaveLength(1);

		const legal = items[0];
		expect(legal.title).toBe("Legal");
		expect(legal.slug).toBe("/legal");
		expect(legal.url).toBe("/legal");

		const children = legal.children ?? [];
		expect(children.map((child) => child.title)).toEqual(["Terms", "Privacy"]);
		expect(children.map((child) => child.url)).toEqual(["/legal/terms", "/legal/privacy"]);
	});

	it("returns an empty navigation when the source declares no items", async () => {
		const result = await queryNav("blank");

		expect(
			result.errors,
			`nav("blank") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();
		expect(itemsOf(result)).toHaveLength(0);
	});
});

describe("nav — an unknown navigation is rejected", () => {
	it("fails with a NOT_FOUND error naming the unknown navigation, without leaking paths", async () => {
		expect(
			fs.existsSync(path.join(NAV_SOURCE_DIR, "main-menu.yaml")),
			"no main-menu source may exist",
		).toBe(false);

		const result = await queryNav("main-menu");

		expect(result.errors, 'nav("main-menu") must fail').toBeDefined();
		expect(
			codesOf(result),
			`error codes must be NOT_FOUND, got: ${codesOf(result).join(", ")}`,
		).toEqual(["NOT_FOUND"]);
		expect(messagesOf(result).join(" ")).toContain("main-menu");
		for (const message of messagesOf(result)) {
			expect(message, `error must not leak a filesystem path: ${message}`).not.toMatch(
				ABSOLUTE_PATH_PATTERN,
			);
		}
	});
});

describe("nav — a broken navigation source fails cleanly", () => {
	it("fails with NOT_FOUND when the source file is missing, without leaking paths", async () => {
		expect(
			fs.existsSync(path.join(NAV_SOURCE_DIR, "events.yaml")),
			"no events source may exist",
		).toBe(false);

		const result = await queryNav("events");

		expect(result.errors, 'nav("events") must fail').toBeDefined();
		expect(
			codesOf(result),
			`error codes must be NOT_FOUND, got: ${codesOf(result).join(", ")}`,
		).toEqual(["NOT_FOUND"]);
		for (const message of messagesOf(result)) {
			expect(message, `error must not leak a filesystem path: ${message}`).not.toMatch(
				ABSOLUTE_PATH_PATTERN,
			);
		}
	});

	it("fails with a clean unusable-navigation error when the source is not valid YAML", async () => {
		const result = await queryNav("partners");

		expect(result.errors, 'nav("partners") must fail').toBeDefined();

		const message = messagesOf(result).join(" ");
		expect(message, `error must name the navigation: ${message}`).toContain("partners");
		expect(message, `error must state the navigation is unusable: ${message}`).toMatch(/unusable/i);
		expect(message, `error must not leak a filesystem path: ${message}`).not.toMatch(
			ABSOLUTE_PATH_PATTERN,
		);
		expect(message, `error must not contain raw parser output: ${message}`).not.toMatch(/yaml/i);
		expect(message, `error must not contain parser line:column markers: ${message}`).not.toMatch(
			/\d+:\d+/,
		);
	});
});
