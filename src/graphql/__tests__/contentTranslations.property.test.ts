/**
 * Property tests (vitest + fast-check, devDependency only — zero runtime
 * dependency added) for the frozen slice 3 contract (TK-73 arbitration,
 * "arbitrage-rawsection-coherence"), decided at the observable integration
 * seam: a generated page + a generated .po catalog through the real in-process
 * content query, the same seam pinned by the TK-53/TK-58 suites, the coherence
 * mirrors and Guy's cucumber steps. The four properties of the frozen
 * acceptance criteria, decidable without an oracle because the expectation is
 * computed from the catalog itself:
 *
 * - P1 coherence: one translation decision per string and per section,
 *   observable identically in both views — for every block of a section, the
 *   element text and the block re-read from the served rawSection must both
 *   equal `catalog.get(srcText) ?? srcText` (the stronger positional form: the
 *   two views agree block by block);
 * - P2 fallback source in both views: a block whose msgstr is empty or whose
 *   msgid is absent keeps its exact source text in the elements AND in the
 *   raw section (the fallback case of P1, asserted separately per the
 *   contract);
 * - P3 idempotence: the read is a fixed point — re-querying the page in the
 *   same locale serves the identical structured view (the pipeline must always
 *   translate the SOURCE tree, never its own output). Generated msgid/msgstr
 *   alphabets are disjoint so no catalog can chain: no single-pass semantics
 *   is idempotent under chaining — the chain semantics are pinned by the named
 *   Install->Run->Lancer unit test and by P1, and the seam-level idempotence
 *   property on chain-free catalogs lives in the unit file;
 * - P4 markdown-skeleton preservation: re-parsed, the translated raw section
 *   keeps the very node skeleton of the source raw section (block kinds,
 *   heading depths, list kinds and inline child kinds) — a msgstr carrying
 *   markdown-significant characters must arrive escaped as literal text, never
 *   injected as syntax.
 *
 * RED today, on the defect itself (never on the infrastructure): the generator
 * pool pairs "Fast" with "Fastest" and "Run" with "Runner" (word-boundary
 * counter-example 1 of Thomas 9afb2556), spans two sections (cross-section
 * contamination counter-example 2) and injects markdown characters into
 * msgstrs (the escape rule, Guy ecf79dc2). fast-check shrinking surfaces the
 * minimal counter-examples of the TK-73 thread, the same fixtures as the named
 * coherence mirrors.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as fc from "fast-check";
import { ApolloServer } from "@apollo/server";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { RootContent } from "mdast";
import { getContentsClass } from "../../lib/utils/getContents.js";
import { nodeText } from "../../lib/utils/mdastText.js";

// Background: FIVECMS_LOCALES="en,fr,cs", "en" default — set before the schema
// and resolver modules load (the SiteLocale enum is built at import time).
const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../schemas.js");
const { resolvers } = await import("../resolvers.js");

const server = new ApolloServer({ typeDefs, resolvers });

const SECTIONS_QUERY = /* GraphQL */ `
	query LocalizedSections($path: String!, $locale: SiteLocale!) {
		content(path: $path, locale: $locale) {
			path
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
					... on FiveListItemElement {
						listItem {
							listKind
							position
							text
						}
					}
				}
			}
		}
	}
`;

type ElementDTO =
	| { heading: { level: number; text: string } }
	| { paragraph: string }
	| { listItem: { listKind: string; position: number; text: string } };
type SectionDTO = { ComponentName: string; rawSection: string | null; elements: ElementDTO[] };
type ContentDTO = { path: string; sections: SectionDTO[] };

async function querySections(pageName: string, locale: string): Promise<ContentDTO> {
	const response = await server.executeOperation(
		{ query: SECTIONS_QUERY, variables: { path: pageName, locale } },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") throw new Error("Expected a single GraphQL result.");
	const result = response.body.singleResult;
	const errors = (result.errors ?? []).map((error) => error.message);
	expect(
		errors,
		`the generated page query in "${locale}" must succeed: ${errors.join("; ")}`,
	).toEqual([]);
	const content = (result.data as { content?: ContentDTO } | undefined)?.content;
	expect(content, "the generated page content must be served").not.toBeNull();
	return content as ContentDTO;
}

// ---------------------------------------------------------------------------
// Generators: pages of losslessly-projecting blocks (rule (a) territory —
// headings, paragraphs and list items whose children are a single text node)
// and catalogs over them. The msgid and msgstr alphabets are disjoint so no
// generated catalog can chain (see the P3 note in the header).
// ---------------------------------------------------------------------------

const SOURCE_WORDS = ["Fast", "Fastest", "Run", "Runner", "Install", "Reliable", "Startup"];
const TRANSLATED_WORDS = ["Rapide", "Lancer", "Not *so* fast", "_Simple_", "a `code` b", "Fiable"];

type BlockKind = "paragraph" | "heading" | "unordered" | "ordered";
type Decision = "translated" | "empty" | "absent";

type BlockSpec = { kind: BlockKind; srcText: string; decision: Decision; msgstr: string };

const blockArb: fc.Arbitrary<BlockSpec> = fc
	.tuple(
		fc.constantFrom(...SOURCE_WORDS),
		fc.constantFrom("paragraph", "heading", "unordered", "ordered") as fc.Arbitrary<BlockKind>,
		fc.constantFrom("translated", "empty", "absent") as fc.Arbitrary<Decision>,
		fc.constantFrom(...TRANSLATED_WORDS),
	)
	.map(([srcText, kind, decision, msgstr]) => ({ kind, srcText, decision, msgstr }));

type SectionSpec = { name: string; blocks: BlockSpec[] };

const sectionArb: fc.Arbitrary<SectionSpec> = fc
	.record({
		name: fc.constantFrom("Facts", "Intro"),
		blocks: fc.array(blockArb, { minLength: 1, maxLength: 3 }),
	})
	.map((section) => ({
		name: section.name,
		blocks: section.blocks.map((block) => ({ ...block })),
	}));

const pageArb: fc.Arbitrary<SectionSpec[]> = fc
	.array(sectionArb, { minLength: 1, maxLength: 2 })
	.filter((sections) => new Set(sections.map((section) => section.name)).size === sections.length);

function blockMarkdown(block: BlockSpec): string {
	switch (block.kind) {
		case "paragraph":
			return block.srcText;
		case "heading":
			return `## ${block.srcText}`;
		case "unordered":
			return `- ${block.srcText}`;
		case "ordered":
			return `1. ${block.srcText}`;
	}
}

function pageBody(sections: SectionSpec[]): string {
	return sections
		.map(
			(section) => `--"${section.name}\n\n${section.blocks.map(blockMarkdown).join("\n\n")}\n\n"--`,
		)
		.join("\n\n");
}

/** The .po catalog actually written on disk: the first decision wins per msgid. */
function diskCatalog(sections: SectionSpec[]): Map<string, string> {
	const entries = new Map<string, string>();
	for (const section of sections) {
		for (const block of section.blocks) {
			if (entries.has(block.srcText)) continue;
			if (block.decision === "translated") entries.set(block.srcText, block.msgstr);
			else if (block.decision === "empty") entries.set(block.srcText, "");
		}
	}
	return entries;
}

/** The frozen expected text of one source string under the disk catalog. */
function expectedText(srcText: string, catalog: Map<string, string>): string {
	const msgstr = catalog.get(srcText);
	return msgstr === undefined || msgstr === "" ? srcText : msgstr;
}

function poText(entries: [string, string][]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map(([msgid, msgstr]) => `msgid "${msgid}"\nmsgstr "${msgstr}"\n`),
	];
	return blocks.join("\n");
}

/** Writes the generated fixture, runs both locale reads, then cleans up. */
async function withGeneratedPage<T>(
	sections: SectionSpec[],
	run: (fr: ContentDTO, en: ContentDTO) => T | Promise<T>,
): Promise<T> {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-coherence-prop-")));
	const pageName = "facts";
	try {
		const pageFile = path.join(root, "content", pageName, "page.md");
		fs.mkdirSync(path.dirname(pageFile), { recursive: true });
		fs.writeFileSync(
			pageFile,
			`---\ntitle: Facts\ndescription: The facts page.\n---\n\n${pageBody(sections)}\n`,
			"utf-8",
		);
		const catalog = diskCatalog(sections);
		if (catalog.size > 0) {
			const localeFile = path.join(root, "locales", pageName, "fr.po");
			fs.mkdirSync(path.dirname(localeFile), { recursive: true });
			fs.writeFileSync(localeFile, poText([...catalog.entries()]), "utf-8");
		}
		vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(path.join(root, "content"));
		const fr = await querySections(pageName, "fr");
		const en = await querySections(pageName, "en");
		return await run(fr, en);
	} finally {
		vi.restoreAllMocks();
		fs.rmSync(root, { recursive: true, force: true });
	}
}

/** The texts of the elements of a section, in served order. */
function elementTexts(section: SectionDTO): string[] {
	return section.elements.map((element) =>
		"heading" in element
			? element.heading.text
			: "paragraph" in element
				? element.paragraph
				: element.listItem.text,
	);
}

/** The texts of the top-level blocks of a raw section, re-read as markdown. */
function rawBlockTexts(rawSection: string): string[] {
	const root = unified().use(remarkParse).parse(rawSection);
	const texts: string[] = [];
	for (const child of root.children) {
		if (child.type === "list") texts.push(...child.children.map((item) => nodeText(item).trim()));
		else texts.push(nodeText(child).trim());
	}
	return texts;
}

/**
 * The node skeleton of a raw section: block kinds, heading depths, list kinds
 * and every inline child kind down to the leaves — text stays "text", so a
 * msgstr injected as emphasis or code changes the skeleton and is caught.
 */
function rawSkeleton(rawSection: string): unknown[] {
	const root = unified().use(remarkParse).parse(rawSection);
	const shape = (node: RootContent): unknown => {
		if (node.type === "text") return "text";
		if (node.type === "heading") return { heading: node.depth };
		if (node.type === "list")
			return { list: node.ordered ? "ordered" : "unordered", items: node.children.map(shape) };
		if (node.type === "listItem") return { listItem: node.children.map(shape) };
		return { [node.type]: "children" in node ? node.children.map(shape) : [] };
	};
	return root.children.map((child) => shape(child));
}

const NUM_RUNS = 40;

describe("Property P1 — coherence: both views of a section tell the same story", () => {
	it("every block reads the same expected text in the elements and in the raw section", async () => {
		await fc.assert(
			fc.asyncProperty(pageArb, async (sections) => {
				const catalog = diskCatalog(sections);
				await withGeneratedPage(sections, (fr) => {
					for (const section of sections) {
						const served = fr.sections.find(
							(candidate) => candidate.ComponentName === section.name,
						);
						expect(served, `the "${section.name}" section must be served`).toBeDefined();
						if (served === undefined) continue;
						const expected = section.blocks.map((block) => expectedText(block.srcText, catalog));
						expect(
							elementTexts(served),
							`the elements of "${section.name}" must carry the frozen per-block decisions; ` +
								`catalog: ${JSON.stringify([...catalog.entries()])}`,
						).toEqual(expected);
						expect(
							rawBlockTexts(served.rawSection as string),
							`the raw section of "${section.name}" must tell the same story as its elements; ` +
								`catalog: ${JSON.stringify([...catalog.entries()])}`,
						).toEqual(expected);
					}
				});
				// fast-check v4: an async predicate resolving to a falsy value counts
				// as a failure — assertions throw on failure, passing ends with true.
				return true;
			}),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe("Property P2 — fallback keeps the source text in both views", () => {
	it("a block with an empty msgstr or an absent msgid reads its exact source in both views", async () => {
		await fc.assert(
			fc.asyncProperty(pageArb, async (sections) => {
				const catalog = diskCatalog(sections);
				await withGeneratedPage(sections, (fr) => {
					for (const section of sections) {
						const served = fr.sections.find(
							(candidate) => candidate.ComponentName === section.name,
						);
						if (served === undefined) continue;
						const elements = elementTexts(served);
						const raw = rawBlockTexts(served.rawSection as string);
						section.blocks.forEach((block, index) => {
							if (expectedText(block.srcText, catalog) !== block.srcText) return;
							expect(
								elements[index],
								`"${block.srcText}" is in fallback: its element must stay source`,
							).toBe(block.srcText);
							expect(
								raw[index],
								`"${block.srcText}" is in fallback: its raw section block must stay source`,
							).toBe(block.srcText);
						});
					}
				});
				// fast-check v4: an async predicate resolving to a falsy value counts
				// as a failure — assertions throw on failure, passing ends with true.
				return true;
			}),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe("Property P3 — idempotence: the translated read is a fixed point", () => {
	it("re-querying the page in the same locale serves the identical structured view", async () => {
		await fc.assert(
			fc.asyncProperty(pageArb, async (sections) => {
				await withGeneratedPage(sections, async () => {
					const first = await querySections("facts", "fr");
					const second = await querySections("facts", "fr");
					expect(second.sections).toEqual(first.sections);
				});
				// fast-check v4: an async predicate resolving to a falsy value counts
				// as a failure — assertions throw on failure, passing ends with true.
				return true;
			}),
			{ numRuns: NUM_RUNS },
		);
	});
});

describe("Property P4 — the markdown skeleton survives translation", () => {
	it("the translated raw section re-parses to the very node skeleton of the source", async () => {
		await fc.assert(
			fc.asyncProperty(pageArb, async (sections) => {
				await withGeneratedPage(sections, (fr, en) => {
					for (const section of sections) {
						const translated = fr.sections.find(
							(candidate) => candidate.ComponentName === section.name,
						);
						const source = en.sections.find(
							(candidate) => candidate.ComponentName === section.name,
						);
						if (translated === undefined || source === undefined) continue;
						expect(
							rawSkeleton(translated.rawSection as string),
							`the raw section skeleton of "${section.name}" must be preserved — a msgstr may ` +
								"carry markdown-significant characters but they must arrive escaped as literal text",
						).toEqual(rawSkeleton(source.rawSection as string));
					}
				});
				// fast-check v4: an async predicate resolving to a falsy value counts
				// as a failure — assertions throw on failure, passing ends with true.
				return true;
			}),
			{ numRuns: NUM_RUNS },
		);
	});
});

afterAll(() => {
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
});
