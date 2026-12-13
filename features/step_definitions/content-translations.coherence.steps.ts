/**
 * cucumber-js step definitions for the @coherence scenarios of
 * features/content-translations.feature (TK-78, slice 3, production chain v2
 * step 1: the executable layer of the frozen contract).
 *
 * Seam — deliberately identical to the one pinned by the TK-53/TK-58
 * integration suites, so the BDD run and the vitest mirrors probe the same
 * real surface:
 * - an in-process ApolloServer over the real typeDefs/resolvers
 *   (src/graphql/schemas.js + src/graphql/resolvers.js);
 * - the locales are configured through FIVECMS_LOCALES before the schema
 *   modules load (the SiteLocale enum is built at import time);
 * - every scenario gets a throwaway content + locales root pair, and the
 *   static CONTENT_PATH getter of getContentsClass is rewired at the fixture
 *   (the same getter seam the vitest suite drives with vi.spyOn);
 * - locale files follow the maintenance-pass layout
 *   <localesRoot>/<pageKey>/<locale>.po, written with the same PO shape.
 *
 * Expected state against staging 1d84d04 (the implementation lands later in
 * the chain — red on the defect, never on the infrastructure, by design):
 * - GREEN guard rails (whole-msgid fixtures hold today as they will under
 *   the frozen D implementation):
 *   "The raw section and the elements of a section tell the same story",
 *   "A section's raw section keeps untranslated strings in the source
 *   language";
 * - RED defect guards (the three defects the frozen contract closes):
 *   "A translation is replaced where it is content, nowhere else" —
 *   split/join rewrites "Fastest thing" into "Rapideest thing";
 *   "A string recorded for one section is not rewritten in another
 *   section's raw section" — the page-wide catalog contaminates other
 *   sections' raw sections;
 *   "A msgstr holding markdown characters arrives escaped, never injected
 *   as syntax" — the msgstr syntax is injected verbatim into the raw
 *   section instead of arriving escaped as literal text.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { After, AfterAll, Before, Given, Then, When } from "@cucumber/cucumber";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../src/lib/utils/getContents.js";
import { nodeText } from "../../src/lib/utils/mdastText.js";

// Background: FIVECMS_LOCALES="en,fr,cs", "en" default (first declared) —
// set before the schema/resolver modules below are imported, exactly like
// the pinned integration seam.
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../../src/graphql/schemas.js");
const { resolvers } = await import("../../src/graphql/resolvers.js");

// ---------------------------------------------------------------------------
// Fixture seam: one throwaway app workspace per scenario
// ---------------------------------------------------------------------------

/** The content root of the current scenario fixture, or null between runs. */
let fixtureContentRoot: string | null = null;

Object.defineProperty(getContentsClass, "CONTENT_PATH", {
	get(): string {
		if (fixtureContentRoot === null) {
			throw new Error("BDD fixture missing: no scenario workspace is active.");
		}
		return fixtureContentRoot;
	},
	configurable: true,
});

/** Per-page reading order captured from the "declared as" docstrings. */
type DeclaredPage = {
	/** Block texts in author reading order, per block kind. */
	listItemTexts: string[];
	paragraphTexts: string[];
};

type Fixture = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	pages: Map<string, DeclaredPage>;
	/** Given-step translations recorded per "<page>/<locale>", flushed on query. */
	pending: Map<string, { msgid: string; msgstr: string }[]>;
	/** Given-step "no locale file records X" assertions, per page. */
	absentMsgids: Map<string, string[]>;
};

let fixture: Fixture | null = null;

function activeFixture(): Fixture {
	if (fixture === null) throw new Error("No scenario fixture is active.");
	return fixture;
}

const tempRoots: string[] = [];

Before(() => {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-bdd-coherence-")));
	tempRoots.push(root);
	fixture = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		pages: new Map(),
		pending: new Map(),
		absentMsgids: new Map(),
	};
	fixtureContentRoot = fixture.contentRoot;
});

After(() => {
	if (fixture !== null) fs.rmSync(fixture.root, { recursive: true, force: true });
	fixture = null;
	fixtureContentRoot = null;
});

AfterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

/** Serializes PO entries with the standard empty header, like the repo's files. */
function poText(entries: { msgid: string; msgstr: string }[]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map((entry) => `msgid "${entry.msgid}"\nmsgstr "${entry.msgstr}"\n`),
	];
	return blocks.join("\n");
}

/** Parses the "declared as" docstring: sections, list items and paragraphs. */
function captureDeclaredPage(pageName: string, content: string): void {
	const active = activeFixture();
	const page: DeclaredPage = { listItemTexts: [], paragraphTexts: [] };
	for (const rawLine of content.split("\n")) {
		const line = rawLine.trim();
		if (line === "" || line.startsWith(`--"`) || line === `"--`) continue;
		const bullet = /^-\s+(.*)$/.exec(line);
		if (bullet !== null && bullet[1] !== undefined) {
			page.listItemTexts.push(bullet[1].trim());
			continue;
		}
		const ordered = /^\d+\.\s+(.*)$/.exec(line);
		if (ordered !== null && ordered[1] !== undefined) {
			page.listItemTexts.push(ordered[1].trim());
			continue;
		}
		if (!line.startsWith("#")) page.paragraphTexts.push(line);
	}
	active.pages.set(pageName, page);
}

/** Writes the fixture page: frontmatter plus the declared content body. */
function writePageFile(pageName: string, content: string): void {
	const active = activeFixture();
	const file = path.join(active.contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	const markdown = `---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${content.trim()}\n`;
	fs.writeFileSync(file, markdown, "utf-8");
}

/** Given: the page exists on disk exactly as declared. */
Given(/^a page "([^"]+)" declared as:$/, (pageName: string, content: string) => {
	captureDeclaredPage(pageName, content);
	writePageFile(pageName, content);
});

/** Background: the locale configuration seam (env set at module load). */
Given(
	/^the app is configured with the locales "en", "fr" and "cs", "en" being the default locale$/,
	() => {
		// The configuration is the FIVECMS_LOCALES env set before the schema
		// loads; nothing else is observable at the business seam.
	},
);

function localeFile(pageName: string, locale: string): string {
	return path.join(activeFixture().localesRoot, pageName, `${locale}.po`);
}

function recordPending(pageName: string, locale: string, msgid: string, msgstr: string): void {
	const key = `${pageName}/${locale}`;
	const entries = activeFixture().pending.get(key) ?? [];
	entries.push({ msgid, msgstr });
	activeFixture().pending.set(key, entries);
}

/** Given: the locale file records a non-empty translation for a source string. */
Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" records the translation "([^"]+)" for "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		recordPending(pageName, locale, msgid, msgstr);
	},
);

/** Given: the locale file records the msgid with an empty msgstr. */
Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" records the msgid "([^"]+)" with an empty msgstr$/,
	(pageName: string, locale: string, msgid: string) => {
		recordPending(pageName, locale, msgid, "");
	},
);

/** Given: no locale file of the page records this source string. */
Given(/^no locale file of the "([^"]+)" page records "([^"]+)"$/, (pageName: string, msgid: string) => {
	const absent = activeFixture().absentMsgids.get(pageName) ?? [];
	absent.push(msgid);
	activeFixture().absentMsgids.set(pageName, absent);
});

// ---------------------------------------------------------------------------
// GraphQL seam
// ---------------------------------------------------------------------------

const server = new ApolloServer({ typeDefs, resolvers });
await server.start();

AfterAll(async () => {
	await server.stop();
});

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
							nestedItems {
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
		}
	}
`;

type HeadingElementDTO = { heading: { level: number; text: string } };
type ParagraphElementDTO = { paragraph: string };
type ListItemDTO = { listKind: string; position: number; text: string };
type ListItemElementDTO = { listItem: ListItemDTO };
type ElementDTO = HeadingElementDTO | ParagraphElementDTO | ListItemElementDTO;
type SectionDTO = { ComponentName: string; rawSection: string | null; elements: ElementDTO[] };
type ContentDTO = { path: string; sections: SectionDTO[] };

type LastQuery = {
	pageName: string;
	locale: string;
	errors: readonly string[];
	content: ContentDTO | null;
};

let lastQuery: LastQuery | null = null;

function flushLocaleFiles(): void {
	const active = activeFixture();
	for (const [key, entries] of active.pending) {
		const [pageName, locale] = key.split("/") as [string, string];
		fs.mkdirSync(path.dirname(localeFile(pageName, locale)), { recursive: true });
		fs.writeFileSync(localeFile(pageName, locale), poText(entries), "utf-8");
	}
	active.pending.clear();
}

function assertAbsentMsgids(pageName: string): void {
	const active = activeFixture();
	for (const msgid of active.absentMsgids.get(pageName) ?? []) {
		const pageDir = path.join(active.localesRoot, pageName);
		if (!fs.existsSync(pageDir)) continue;
		for (const file of fs.readdirSync(pageDir)) {
			const text = fs.readFileSync(path.join(pageDir, file), "utf-8");
			if (text.includes(`msgid "${msgid}"`)) {
				throw new Error(`A locale file of the "${pageName}" page records "${msgid}".`);
			}
		}
	}
}

/** When: the structured view of the page is queried in the locale. */
When(
	/^the sections of the (?:page "([^"]+)"|"([^"]+)" page) are queried in the locale "([^"]+)"$/,
	async (pageQuoted: string | undefined, pageLegacy: string | undefined, locale: string) => {
		const pageName = pageQuoted ?? pageLegacy;
		if (pageName === undefined) throw new Error("The page name is missing from the step.");
		flushLocaleFiles();
		assertAbsentMsgids(pageName);

		const response = await server.executeOperation(
			{ query: SECTIONS_QUERY, variables: { path: pageName, locale } },
			{ contextValue: { req: { headers: {} } } },
		);
		if (response.body.kind !== "single") {
			throw new Error("Expected a single GraphQL result.");
		}
		const result = response.body.singleResult;
		lastQuery = {
			pageName,
			locale,
			errors: (result.errors ?? []).map((error) => error.message),
			content: (result.data as { content?: ContentDTO } | undefined)?.content ?? null,
		};
	},
);

function requireLastQuery(): LastQuery {
	if (lastQuery === null) throw new Error("No content query has been executed yet.");
	return lastQuery;
}

function requireContent(): { query: LastQuery; content: ContentDTO } {
	const query = requireLastQuery();
	if (query.content === null) {
		throw new Error(`The content query failed: ${query.errors.join("; ") || "no content served"}`);
	}
	return { query, content: query.content };
}

function sectionOf(name: string): SectionDTO {
	const { content } = requireContent();
	const section = content.sections.find((candidate) => candidate.ComponentName === name);
	if (section === undefined) {
		throw new Error(
			`No section named "${name}" is served; sections: ${
				content.sections.map((candidate) => `"${candidate.ComponentName}"`).join(", ") || "none"
			}.`,
		);
	}
	return section;
}

function requireRawSection(name: string): string {
	const section = sectionOf(name);
	if (section.rawSection === null) {
		throw new Error(`The "${name}" section carries no raw section.`);
	}
	return section.rawSection;
}

// ---------------------------------------------------------------------------
// Then steps — the two views of one section
// ---------------------------------------------------------------------------

/**
 * Then: the section's raw section carries this translation. Containment of
 * the translated string is the observable; the source string may legitimately
 * survive inside longer words elsewhere in the section.
 */
Then(
	/^the raw section of the "([^"]+)" section carries the translation "([^"]+)" for "([^"]+)"$/,
	(sectionName: string, msgstr: string, msgid: string) => {
		const raw = requireRawSection(sectionName);
		if (!raw.includes(msgstr)) {
			throw new Error(
				`The "${sectionName}" raw section does not carry the translation "${msgstr}" ` +
					`recorded for "${msgid}"; it reads:\n${raw}`,
			);
		}
	},
);

/** Then: the section's raw section still reads this source string verbatim. */
Then(
	/^the raw section of the "([^"]+)" section keeps "([^"]+)" in the source language$/,
	(sectionName: string, source: string) => {
		const raw = requireRawSection(sectionName);
		if (!raw.includes(source)) {
			throw new Error(
				`The "${sectionName}" raw section no longer reads "${source}" in the source ` +
					`language; it reads:\n${raw}`,
			);
		}
	},
);

/**
 * Then: the raw section reads back as the blocks the author wrote, holding
 * the given text as literal content — its markdown-significant characters
 * escaped, never injected as markdown syntax.
 */
Then(
	/^the raw section of the "([^"]+)" section holds "([^"]+)" as literal text, its markdown characters escaped$/,
	(sectionName: string, literal: string) => {
		const raw = requireRawSection(sectionName);
		const root = unified().use(remarkParse).parse(raw);
		const topLevel = root.children;
		if (topLevel.length !== 1 || topLevel[0] === undefined) {
			throw new Error(
				`The "${sectionName}" raw section no longer reads back as the one block the ` +
					`author wrote (${topLevel.length} top-level blocks); it reads:\n${raw}`,
			);
		}
		const block = topLevel[0];
		if (block.type !== "list") {
			throw new Error(
				`The "${sectionName}" raw section no longer reads back as the author's list ` +
					`(found a "${block.type}" block); it reads:\n${raw}`,
			);
		}
		if (block.children.length !== 1 || block.children[0] === undefined) {
			throw new Error(
				`The "${sectionName}" raw section no longer reads back as the author's single ` +
					`list item (${block.children.length} items); it reads:\n${raw}`,
			);
		}
		const itemText = nodeText(block.children[0]).trim();
		if (itemText !== literal) {
			throw new Error(
				`The "${sectionName}" raw section does not hold "${literal}" as literal text: ` +
					`read back, the item is "${itemText}" — markdown characters were injected as ` +
					`syntax, not escaped; it reads:\n${raw}`,
			);
		}
	},
);

/** Element texts of the current query, top level only, per block kind. */
function servedListItemTexts(): string[] {
	const { content } = requireContent();
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			if ("listItem" in element) texts.push(element.listItem.text);
		}
	}
	return texts;
}

function servedParagraphTexts(): string[] {
	const { content } = requireContent();
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			if ("paragraph" in element) texts.push(element.paragraph);
		}
	}
	return texts;
}

/**
 * Then: the element of the source list item reads this text. The item is
 * identified by its position in the page the scenario declared (elements
 * carry no msgids — the fixture order is the author's reading order).
 */
Then(
	/^the element of the source list item "([^"]+)" comes back reading "([^"]+)"$/,
	(source: string, expected: string) => {
		const declared = declaredTextsOfPage("listItemTexts");
		const index = declared.indexOf(source);
		if (index === -1) {
			throw new Error(`The scenario page never declared the source list item "${source}".`);
		}
		const served = servedListItemTexts();
		if (served[index] !== expected) {
			throw new Error(
				`The element of the source list item "${source}" (position ${index + 1}) comes ` +
					`back reading ${JSON.stringify(served[index] ?? null)}, expected "${expected}"; ` +
					`items served in order: ${JSON.stringify(served)}.`,
			);
		}
	},
);

/** Then: the element of the source paragraph reads this text (same seam). */
Then(
	/^the element of the source paragraph "([^"]+)" comes back reading "([^"]+)"$/,
	(source: string, expected: string) => {
		const declared = declaredTextsOfPage("paragraphTexts");
		const index = declared.indexOf(source);
		if (index === -1) {
			throw new Error(`The scenario page never declared the source paragraph "${source}".`);
		}
		const served = servedParagraphTexts();
		if (served[index] !== expected) {
			throw new Error(
				`The element of the source paragraph "${source}" comes back reading ` +
					`${JSON.stringify(served[index] ?? null)}, expected "${expected}"; paragraphs ` +
					`served in order: ${JSON.stringify(served)}.`,
			);
		}
	},
);

function declaredTextsOfPage(kind: "listItemTexts" | "paragraphTexts"): string[] {
	const { query } = requireContent();
	const page = activeFixture().pages.get(query.pageName);
	if (page === undefined) {
		throw new Error(`The scenario never declared the page "${query.pageName}".`);
	}
	return page[kind];
}

/** Then: the last content query succeeded without an error. */
Then(/^the query succeeds without an error$/, () => {
	const query = requireLastQuery();
	if (query.errors.length > 0) {
		throw new Error(`The query failed: ${query.errors.join("; ")}`);
	}
});
