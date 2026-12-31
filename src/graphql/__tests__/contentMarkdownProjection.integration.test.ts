import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../lib/utils/getContents.js";
import { PoFile } from "../../lib/utils/poFile.js";

const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../schemas.js");
const { resolvers } = await import("../resolvers.js");

type MarkDTO = { style: string; start: number; end: number };
type HeadingDTO = { level: number; text: string; markdownText?: string; marks: MarkDTO[] };
type ParagraphDTO = { paragraph: string; markdownText?: string; marks: MarkDTO[] };
type ListItemDTO = {
	listKind: "UNORDERED" | "ORDERED";
	position: number;
	text: string;
	markdownText?: string;
	marks: MarkDTO[];
	nestedItems?: { listItem: ListItemDTO }[] | null;
};
type ElementDTO = { heading: HeadingDTO } | ParagraphDTO | { listItem: ListItemDTO };
type SectionDTO = { ComponentName: string; rawSection: string | null; elements: ElementDTO[] };
type ContentDTO = { path: string; rawMarkdown: string; sections: SectionDTO[] };
type Translation = { msgid: string; msgstr: string };

const server = new ApolloServer({ typeDefs, resolvers });
const tempRoots: string[] = [];

function marksSelection(): string {
	return "marks { style start end }";
}

function listItemSelection(includeMarkdown: boolean, depth: number): string {
	const markdown = includeMarkdown ? "markdownText" : "";
	const nested =
		depth > 0
			? `nestedItems { listItem { ${listItemSelection(includeMarkdown, depth - 1)} } }`
			: "";
	return `listKind position text ${markdown} ${marksSelection()} ${nested}`;
}

function elementsSelection(includeMarkdown: boolean): string {
	const markdown = includeMarkdown ? "markdownText" : "";
	return `
		... on FiveHeadingElement {
			heading { level text ${markdown} ${marksSelection()} }
		}
		... on FiveParagraphElement {
			paragraph ${markdown} ${marksSelection()}
		}
		... on FiveListItemElement {
			listItem { ${listItemSelection(includeMarkdown, 2)} }
		}
	`;
}

const FLAT_QUERY = `
	query ThomasFlatContract($path: String!, $locale: SiteLocale!) {
		content(path: $path, locale: $locale) {
			path
			rawMarkdown
			sections {
				ComponentName
				rawSection
				elements { ${elementsSelection(false)} }
			}
		}
	}
`;

const PROJECTION_QUERY = `
	query ThomasMarkdownProjection($path: String!, $locale: SiteLocale!) {
		content(path: $path, locale: $locale) {
			path
			rawMarkdown
			sections {
				ComponentName
				rawSection
				elements { ${elementsSelection(true)} }
			}
		}
	}
`;

async function runQuery(query: string, variables?: Record<string, unknown>) {
	const response = await server.executeOperation(
		{ query, variables },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") throw new Error("Expected a single GraphQL result.");
	return response.body.singleResult;
}

async function executeContent(query: string, pageName: string, locale = "en") {
	return runQuery(query, { path: pageName, locale });
}

function contentOf(result: Awaited<ReturnType<typeof runQuery>>): ContentDTO {
	const errors = (result.errors ?? []).map((error) => error.message);
	expect(errors, `the content query must succeed: ${errors.join("; ")}`).toEqual([]);
	const content = (result.data as { content?: ContentDTO } | undefined)?.content;
	expect(content, "the content must be served").toBeDefined();
	return content as ContentDTO;
}

function sectionOf(content: ContentDTO, componentName: string): SectionDTO {
	const section = content.sections.find((candidate) => candidate.ComponentName === componentName);
	expect(section, `the "${componentName}" section must be served`).toBeDefined();
	return section as SectionDTO;
}

function headingOf(section: SectionDTO): HeadingDTO {
	const element = section.elements.find((candidate) => "heading" in candidate);
	if (element === undefined || !("heading" in element)) throw new Error("Missing heading element.");
	return element.heading;
}

function paragraphOf(section: SectionDTO): ParagraphDTO {
	const element = section.elements.find((candidate) => "paragraph" in candidate);
	if (element === undefined || !("paragraph" in element))
		throw new Error("Missing paragraph element.");
	return element;
}

function listItemsOf(section: SectionDTO): ListItemDTO[] {
	return section.elements.flatMap((element) => ("listItem" in element ? [element.listItem] : []));
}

function expectProjection(
	element: { text: string; markdownText?: string },
	flat: string,
	markdown: string,
): void {
	expect(element.text).toBe(flat);
	expect(element.markdownText).toBe(markdown);
}

function expectMarkPhrase(text: string, marks: MarkDTO[], style: string, phrase: string): void {
	const chars = Array.from(text);
	const matching = marks.filter((mark) => mark.style === style);
	expect(matching).toHaveLength(1);
	expect(chars.slice(matching[0].start, matching[0].end).join("")).toBe(phrase);
}

function makePage(pageName: string, body: string, translations: readonly Translation[] = []): void {
	const root = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-markdown-projection-")),
	);
	const contentRoot = path.join(root, "content");
	const localesRoot = path.join(root, "locales");
	const pageFile = path.join(contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(pageFile), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	fs.writeFileSync(
		pageFile,
		`---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${body.trim()}\n`,
		"utf-8",
	);
	if (translations.length > 0) {
		const localeFile = path.join(localesRoot, pageName, "fr.po");
		fs.mkdirSync(path.dirname(localeFile), { recursive: true });
		fs.writeFileSync(
			localeFile,
			PoFile.serialize({
				headerComments: [],
				entries: translations.map((entry) => ({ ...entry })),
			}),
			"utf-8",
		);
	}
	tempRoots.push(root);
	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(contentRoot);
}

beforeAll(async () => {
	await server.start();
});

afterEach(() => {
	vi.restoreAllMocks();
});

afterAll(async () => {
	await server.stop();
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
});

const SOURCE_SECTION = `--"Hero

## Ship *carefully*, ship **fast**

We publish *emphasis* and **strong** structure.

- Emphasized *list items* are strings of their own
- Plain items

"--`;

describe("frozen flat contract guards", () => {
	it("preserves flat fields, marks, structure, and rawMarkdown", async () => {
		makePage("article-flat", SOURCE_SECTION);
		const content = contentOf(await executeContent(FLAT_QUERY, "article-flat"));
		expect(content.rawMarkdown).toContain("## Ship *carefully*, ship **fast**");
		expect(content.rawMarkdown).toContain("We publish *emphasis* and **strong** structure.");
		const section = sectionOf(content, "Hero");
		expect(section.elements).toHaveLength(4);
		const heading = headingOf(section);
		expect(heading.level).toBe(2);
		expect(heading.text).toBe("Ship carefully, ship fast");
		expect(heading.marks).toEqual([
			{ style: "emphasis", start: 5, end: 14 },
			{ style: "strong", start: 21, end: 25 },
		]);
		const paragraph = paragraphOf(section);
		expect(paragraph.paragraph).toBe("We publish emphasis and strong structure.");
		expectMarkPhrase(paragraph.paragraph, paragraph.marks, "emphasis", "emphasis");
		expectMarkPhrase(paragraph.paragraph, paragraph.marks, "strong", "strong");
		const items = listItemsOf(section);
		expect(
			items.map((item) => ({ listKind: item.listKind, position: item.position, text: item.text })),
		).toEqual([
			{
				listKind: "UNORDERED",
				position: 1,
				text: "Emphasized list items are strings of their own",
			},
			{ listKind: "UNORDERED", position: 2, text: "Plain items" },
		]);
		expectMarkPhrase(items[0].text, items[0].marks, "emphasis", "list items");
		expect(items[1].marks).toEqual([]);
	});

	it("keeps marks offsets in code points of flat text", async () => {
		makePage("article-astral", `--"Hero\n\nAllons 🚀 *vite* là-bas.\n\n"--`);
		const content = contentOf(await executeContent(FLAT_QUERY, "article-astral"));
		const paragraph = paragraphOf(sectionOf(content, "Hero"));
		expect(paragraph.paragraph).toBe("Allons 🚀 vite là-bas.");
		expect(paragraph.marks).toEqual([{ style: "emphasis", start: 9, end: 13 }]);
		expect(Array.from(paragraph.paragraph).slice(9, 13).join("")).toBe("vite");
	});
});

describe("additive markdownText schema", () => {
	it.each(["HeadingElement", "FiveParagraphElement", "ListItemElement"])(
		"exposes non-null markdownText on %s",
		async (typeName) => {
			const result = await runQuery(`
				{
					__type(name: "${typeName}") {
						fields { name type { kind ofType { kind name } } }
					}
				}
			`);
			expect(result.errors ?? []).toEqual([]);
			const data = result.data as
				| {
						__type: {
							fields: {
								name: string;
								type: { kind: string; ofType: { kind: string; name: string } };
							}[];
						} | null;
				  }
				| undefined;
			const field = data?.__type?.fields.find((candidate) => candidate.name === "markdownText");
			expect(field?.type).toEqual({
				kind: "NON_NULL",
				ofType: { kind: "SCALAR", name: "String" },
			});
		},
	);
});

describe("additive markdownText projection", () => {
	it("projects source heading, paragraph, and list items without replacing flat fields", async () => {
		makePage("article-source", SOURCE_SECTION);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "article-source"));
		expect(content.rawMarkdown).toContain("## Ship *carefully*, ship **fast**");
		const section = sectionOf(content, "Hero");
		const heading = headingOf(section);
		expectProjection(heading, "Ship carefully, ship fast", "Ship *carefully*, ship **fast**");
		expect(heading.marks).toEqual([
			{ style: "emphasis", start: 5, end: 14 },
			{ style: "strong", start: 21, end: 25 },
		]);
		const paragraph = paragraphOf(section);
		expect(paragraph.paragraph).toBe("We publish emphasis and strong structure.");
		expect(paragraph.markdownText).toBe("We publish *emphasis* and **strong** structure.");
		expectMarkPhrase(paragraph.paragraph, paragraph.marks, "emphasis", "emphasis");
		expectMarkPhrase(paragraph.paragraph, paragraph.marks, "strong", "strong");
		const items = listItemsOf(section);
		expectProjection(
			items[0],
			"Emphasized list items are strings of their own",
			"Emphasized *list items* are strings of their own",
		);
		expectProjection(items[1], "Plain items", "Plain items");
		expectMarkPhrase(items[0].text, items[0].marks, "emphasis", "list items");
		expect(items[1].marks).toEqual([]);
	});

	it("keeps plain content identical in both projections", async () => {
		makePage(
			"article-plain",
			`--"Plain

# About Our Company

We are a team.

- Fast
- Reliable

"--`,
		);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "article-plain"));
		const section = sectionOf(content, "Plain");
		expectProjection(headingOf(section), "About Our Company", "About Our Company");
		const paragraph = paragraphOf(section);
		expect(paragraph.paragraph).toBe("We are a team.");
		expect(paragraph.markdownText).toBe("We are a team.");
		expect(paragraph.marks).toEqual([]);
		const items = listItemsOf(section);
		expectProjection(items[0], "Fast", "Fast");
		expectProjection(items[1], "Reliable", "Reliable");
		expect(items.map((item) => item.listKind)).toEqual(["UNORDERED", "UNORDERED"]);
		expect(items.map((item) => item.position)).toEqual([1, 2]);
	});

	it("keeps nested and multi-block list item projections separate", async () => {
		makePage(
			"article-blocks",
			`--"Facts

- First *paragraph*

  Second **paragraph**
  - Nested *item*

"--`,
		);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "article-blocks"));
		const section = sectionOf(content, "Facts");
		expect(section.elements).toHaveLength(1);
		const item = listItemsOf(section)[0];
		expectProjection(
			item,
			"First paragraphSecond paragraph",
			"First *paragraph*\n\nSecond **paragraph**",
		);
		expect(item.markdownText).not.toContain("Nested");
		expect(item.nestedItems).toHaveLength(1);
		const nestedElement = item.nestedItems?.[0];
		expect(nestedElement).toBeDefined();
		if (nestedElement === undefined) throw new Error("Missing nested list item.");
		expectProjection(nestedElement.listItem, "Nested item", "Nested *item*");
	});

	it("returns an empty string for an item with no own non-list blocks", async () => {
		makePage(
			"article-empty-item",
			`--"Facts

-
  - Nested *item*

"--`,
		);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "article-empty-item"));
		const item = listItemsOf(sectionOf(content, "Facts"))[0];
		expectProjection(item, "", "");
		expect(item.marks).toEqual([]);
		expect(item.nestedItems).toHaveLength(1);
		const nested = item.nestedItems?.[0]?.listItem;
		expect(nested).toBeDefined();
		if (nested === undefined) throw new Error("Missing nested list item.");
		expectProjection(nested, "Nested item", "Nested *item*");
	});

	it("escapes literal Markdown characters in source text", async () => {
		makePage(
			"article-escaped",
			`--"Hero

Ship \\*not emphasis\\*.

"--`,
		);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "article-escaped"));
		const paragraph = paragraphOf(sectionOf(content, "Hero"));
		expect(paragraph.paragraph).toBe("Ship *not emphasis*.");
		expect(paragraph.markdownText).toBe("Ship \\*not emphasis\\*.");
		expect(paragraph.marks).toEqual([]);
	});

	it("keeps a flat translated msgstr literal and escaped", async () => {
		makePage(
			"facts-flat-translation",
			`--"Facts

- Fast

"--`,
			[{ msgid: "Fast", msgstr: "Not *so* fast" }],
		);
		const content = contentOf(
			await executeContent(PROJECTION_QUERY, "facts-flat-translation", "fr"),
		);
		const item = listItemsOf(sectionOf(content, "Facts"))[0];
		expectProjection(item, "Not *so* fast", "Not \\*so\\* fast");
		expect(item.marks).toEqual([]);
	});

	it("projects marker-aware translations from the translated tree", async () => {
		makePage(
			"news-marker-translation",
			`--"News

Breaking changes at the *universe* scale.

"--`,
			[
				{
					msgid: "Breaking changes at the {em}universe{/em} scale.",
					msgstr: "Des changements majeurs {em}dans l'univers{/em}.",
				},
			],
		);
		const content = contentOf(
			await executeContent(PROJECTION_QUERY, "news-marker-translation", "fr"),
		);
		const paragraph = paragraphOf(sectionOf(content, "News"));
		expect(paragraph.paragraph).toBe("Des changements majeurs dans l'univers.");
		expect(paragraph.markdownText).toBe("Des changements majeurs *dans l'univers*.");
		expect(paragraph.marks).toEqual([{ style: "emphasis", start: 24, end: 38 }]);
		expectMarkPhrase(paragraph.paragraph, paragraph.marks, "emphasis", "dans l'univers");
	});

	it.each([
		{
			label: "empty",
			pageName: "article-empty-translation",
			translations: [{ msgid: "Ship {em}carefully{/em}", msgstr: "" }],
		},
		{ label: "missing", pageName: "article-missing-translation", translations: [] },
	])(
		"falls back to the source projection for a $label translation",
		async ({ pageName, translations }) => {
			makePage(
				pageName,
				`--"Hero

## Ship *carefully*

"--`,
				translations,
			);
			const content = contentOf(await executeContent(PROJECTION_QUERY, pageName, "fr"));
			const heading = headingOf(sectionOf(content, "Hero"));
			expectProjection(heading, "Ship carefully", "Ship *carefully*");
		},
	);

	it.each([
		{
			language: "English",
			source: "Ship *carefully*, ship **fast**",
			flat: "Ship carefully, ship fast",
			markdown: "Ship *carefully*, ship **fast**",
		},
		{
			language: "French",
			source: "Lancer *prudemment*, **rapidement**",
			flat: "Lancer prudemment, rapidement",
			markdown: "Lancer *prudemment*, **rapidement**",
		},
		{
			language: "Czech",
			source: "Spustit *opatrně*, **rychle**",
			flat: "Spustit opatrně, rychle",
			markdown: "Spustit *opatrně*, **rychle**",
		},
	])("keeps inline markers in $language content", async ({ language, source, flat, markdown }) => {
		const pageName = `article-language-${language.toLowerCase()}`;
		makePage(pageName, `--"Hero\n\n## ${source}\n\n"--`);
		const content = contentOf(await executeContent(PROJECTION_QUERY, pageName));
		expectProjection(headingOf(sectionOf(content, "Hero")), flat, markdown);
	});

	it("keeps custom brace markup literal and does not convert markers to HTML", async () => {
		makePage(
			"custom-literal",
			`--"Custom

## Ship *carefully*, ship **fast**

Ship {me}carefully{/em}.

"--`,
		);
		const content = contentOf(await executeContent(PROJECTION_QUERY, "custom-literal"));
		const section = sectionOf(content, "Custom");
		const heading = headingOf(section);
		expectProjection(heading, "Ship carefully, ship fast", "Ship *carefully*, ship **fast**");
		expect(heading.markdownText).not.toMatch(/<\/?(?:em|strong)>/);
		const paragraph = paragraphOf(section);
		expect(paragraph.paragraph).toBe("Ship {me}carefully{/em}.");
		expect(paragraph.markdownText).toBe("Ship {me}carefully{/em}.");
		expect(paragraph.marks).toEqual([]);
	});
});
