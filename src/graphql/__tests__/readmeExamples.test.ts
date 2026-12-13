import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * CI smoke test (frozen contract "arbitrage-rawsection-coherence" §5, COL scope
 * note 2026-12-13): every ```graphql block in README.md must stay valid against
 * the assembled schema.
 *
 * Why it exists: the CEO's "stale build" report during TK-73 was a false lead —
 * the empty `{}` selections in the user's output came from the README examples
 * drifting from the schema (no `... on FiveListItemElement` case since #24), not
 * from the build. This guard turns that class of documentation drift into a red
 * CI run instead of a confusing user report.
 *
 * The README's translated-content example documents the app running with
 * `FIVECMS_LOCALES=en,fr,cs`, so the same env is set before the schema module
 * loads (the startup seam pinned by TK-53) and restored right after.
 *
 * Schema building, parsing and validation all go through the CommonJS `graphql`
 * copy — the same one `@apollo/server` loads at runtime: `@graphql-tools/schema`
 * is the builder Apollo itself uses, and mixing it with the ESM `graphql` realm
 * trips graphql-js' cross-realm instanceOf guard. `typeDefs` is a plain string,
 * so it crosses realms safely; `@graphql-tools/schema` stays undeclared on
 * purpose (it is the server's own transitive builder, locked in
 * package-lock.json — no new dependency per the slice 3 contract).
 */

const require = createRequire(import.meta.url);
const { parse, validate } = require("graphql") as typeof import("graphql");
const { makeExecutableSchema } =
	require("@graphql-tools/schema") as typeof import("@graphql-tools/schema");

const README_PATH = path.join(import.meta.dirname, "..", "..", "..", "README.md");

const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = "en,fr,cs";
const { typeDefs } = await import("../schemas.js");
if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
else process.env.FIVECMS_LOCALES = previousLocalesEnv;

const schema = makeExecutableSchema({ typeDefs });

function readmeGraphqlBlocks(): string[] {
	const markdown = fs.readFileSync(README_PATH, "utf8");
	return [...markdown.matchAll(/^```graphql\n([\s\S]*?)^```$/gm)].map((block) => block[1]);
}

describe("README example queries stay valid against the schema", () => {
	const blocks = readmeGraphqlBlocks();

	it("the README still carries its three example query blocks", () => {
		expect(blocks.length).toBeGreaterThanOrEqual(3);
	});

	blocks.forEach((source, index) => {
		it(`README graphql block ${index + 1} validates against the schema`, () => {
			const document = parse(source);
			expect(validate(schema, document)).toEqual([]);
		});
	});
});
