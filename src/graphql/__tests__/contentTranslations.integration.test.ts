import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../lib/utils/getContents.js";
import { maintainLocaleFiles } from "../../lib/utils/maintainLocaleFiles.js";
import { PoFile } from "../../lib/utils/poFile.js";

/**
 * RED scenario tests for features/content-translations.feature (TK-53,
 * slice 1: translated reads through the content query).
 *
 * One test per Gherkin scenario (the Scenario Outline contributes one test per
 * example: 15 scenarios total), named after it, grouped under one describe per
 * Rule. No Cucumber runner: the .feature file is the living documentation
 * (same convention as the locale-maintenance-wiring suite).
 *
 * Seams pinned for the implementation (Danny), from the feature's resolved
 * conventions and COL's arbitrations (TK-52/TK-53) - none of them is
 * implemented here:
 * - API surface: `content(path: String!, locale: SiteLocale)` with a
 *   `SiteLocale` enum built at startup from FIVECMS_LOCALES. The locale is
 *   always passed as a variable of type SiteLocale, exactly as the feature
 *   names the signature.
 * - Background configuration: FIVECMS_LOCALES="en,fr,cs"; the default locale
 *   is the FIRST declared locale ("en") - COL arbitration 2. The variable is
 *   set in this module before the schema/resolver modules are imported, so an
 *   implementation may build the locale set at import/startup time.
 * - Browser preference: "the reader's browser asks for the locale X" is the
 *   HTTP Accept-Language header (COL arbitration 3). At this in-process
 *   Apollo seam the header is carried on the request context the standard
 *   Apollo integrations provide: contextValue.req.headers["accept-language"].
 * - Test fixtures per scenario: a throwaway pair of roots mirroring the app
 *   layout - content at <tmp>/content (CONTENT_PATH getter spied, same seam
 *   as getContents.validation.test.ts), locale files at <tmp>/locales, i.e.
 *   path.resolve(CONTENT_PATH, "..", "locales") exactly as src/index.ts
 *   derives the locales root, with the page layout <localesRoot>/<pageDir>/
 *   <locale>.po already used by src/data/locales/about/en.po. No fixture ever
 *   touches src/data.
 *
 * Expected state against the current implementation (tip 9f8b99a): 14 RED,
 * 1 GREEN. Every red must be caused by the missing feature, never by broken
 * infrastructure:
 * - the tests passing an explicit locale fail at GraphQL validation: neither
 *   the SiteLocale type nor the locale argument exists yet ("Unknown type
 *   SiteLocale" / "Unknown argument locale");
 * - "The browser preference serves the translated read" and "A translation
 *   edited on disk..."-style reads that resolve without an explicit locale
 *   fail on the served text: no resolver applies any .po translation today;
 * - "Requesting a locale the app was not configured with" fails because the
 *   error never names the locale "de": the query dies on the missing
 *   signature, and "Every locale receives the very same source bytes" and
 *   the rawMarkdown outline examples die on the same missing argument.
 * The single GREEN test is kept unweakened as a guard rail:
 * - "A browser preference without any supported locale falls back to the
 *   default locale": COL arbitration 1 says an unsupported Accept-Language
 *   never errors; today nothing translates and nothing errors, so the
 *   observable contract (source text served, no error) already holds and
 *   must keep holding once locale resolution lands.
 *
 * Slice 2A extension (TK-58): the list scenarios of the three new Rules are
 * appended below, one test per Gherkin scenario. Pinned vocabulary (COL
 * arbitrations, TK-58): list items join the Element union as a dedicated
 * `FiveListItemElement` type carrying a `listItem` object with its list kind
 * (`ListItemKind` enum: UNORDERED | ORDERED), its 1-based position within its
 * own list in author order, its `text` and, for a parent item, its sublist
 * items through `nestedItems` (recursive `FiveListItemElement`s; nested items
 * are never top-level elements). Translation granularity stays flat: one
 * msgid per item, the maintenance-pass keys, exactly as the feature states.
 * Expected state against the current implementation (tip ae1188f): the six
 * structured-view list tests are RED because the schema exposes no
 * `FiveListItemElement`/`ListItemKind` vocabulary (query validation dies on
 * the unknown inline-fragment type — the same seam-level red family as slice
 * 1's "Unknown type SiteLocale"), and `parseMarkdown` drops list blocks from
 * `elements` entirely; the maintenance-pass inspection test and the
 * list-page rawMarkdown test are GREEN guard rails kept unweakened: the
 * maintenance pass already records one msgid per item including nested ones,
 * and rawMarkdown is already served verbatim — both must stay green once
 * lists are served.
 */

// Matches two or more leading absolute path segments, as printed by fs errors.
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

// Background: the app is configured with the locales "en", "fr" and "cs",
// "en" being the default locale (first declared, COL arbitration 2).
const CONFIGURED_LOCALES = ["en", "fr", "cs"];

// Set before the GraphQL modules load so a startup-time build of the locale
// set sees it; restored after the suite.
const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = CONFIGURED_LOCALES.join(",");

const { typeDefs } = await import("../schemas.js");
const { resolvers } = await import("../resolvers.js");

/** The strings the fixture "about" page presents, per the feature scenarios. */
const MISSION = "Our Mission";
const COMPANY_HEADING = "About Our Company";
const TEAM_PARAGRAPH = "We are a team dedicated to building flexible content management solutions.";
const TEAM = "Our Team";
const CAREERS = "Careers";

const MISSION_FR = "Notre mission";
const MISSION_FR_EDITED = "Notre cause";
const MISSION_CS = "Naše mise";
const COMPANY_HEADING_FR = "Notre entreprise";
const TEAM_PARAGRAPH_FR =
	"Nous formons une équipe dédiée à des solutions de gestion de contenu flexibles.";

/** Fixture body: one marked "Hero" section presenting the scenario strings. */
const ABOUT_PAGE_MARKDOWN = `---
title: About
description: The about page.
---

--"Hero

# ${COMPANY_HEADING}

${TEAM_PARAGRAPH}

### ${MISSION}

### ${TEAM}

### ${CAREERS}

"--
`;

type PoEntry = {
	msgid: string;
	msgstr: string;
};

type Workspace = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	aboutFile: string;
	/** Given-step translations recorded per locale, flushed on writeLocaleFiles. */
	pending: Map<string, PoEntry[]>;
};

const tempRoots: string[] = [];

/**
 * Creates a throwaway content + locales root pair for one scenario and points
 * CONTENT_PATH at the temporary content root (the "about" page is the fixture
 * page of every scenario's Given/Background).
 */
function makeWorkspace(): Workspace {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-translations-")));
	const workspace: Workspace = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		aboutFile: path.join(root, "content", "about", "page.md"),
		pending: new Map(),
	};
	fs.mkdirSync(path.join(workspace.contentRoot, "about"), { recursive: true });
	fs.mkdirSync(workspace.localesRoot, { recursive: true });
	fs.writeFileSync(workspace.aboutFile, ABOUT_PAGE_MARKDOWN, "utf-8");
	tempRoots.push(root);
	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(workspace.contentRoot);
	return workspace;
}

/** Serializes PO entries with the standard empty header, like the repo's .po files. */
function poText(entries: PoEntry[]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map((entry) => `msgid "${entry.msgid}"\nmsgstr "${entry.msgstr}"\n`),
	];
	return blocks.join("\n");
}

/** Given: the locale file of the "about" page records this translation for this locale. */
function recordsTranslation(
	workspace: Workspace,
	locale: string,
	msgid: string,
	msgstr: string,
): void {
	const entries = workspace.pending.get(locale) ?? [];
	entries.push({ msgid, msgstr });
	workspace.pending.set(locale, entries);
}

/** Flushes every recorded Given step to <localesRoot>/about/<locale>.po on disk. */
function writeLocaleFiles(workspace: Workspace): void {
	for (const [locale, entries] of workspace.pending) {
		fs.mkdirSync(path.dirname(aboutLocaleFile(workspace, locale)), { recursive: true });
		fs.writeFileSync(aboutLocaleFile(workspace, locale), poText(entries), "utf-8");
	}
	workspace.pending.clear();
}

/** The locale file path of the "about" page for a locale. */
function aboutLocaleFile(workspace: Workspace, locale: string): string {
	return path.join(workspace.localesRoot, "about", `${locale}.po`);
}

// ---------------------------------------------------------------------------
// Slice 2A fixtures: pages holding lists (features/content-translations.feature)
// ---------------------------------------------------------------------------

/** List item strings shared by the slice 2A scenarios. */
const FAST = "Fast";
const RELIABLE = "Reliable";
const FLEXIBLE = "Flexible";
const INSTALL = "Install";
const CONFIGURE = "Configure";
const RUN = "Run";
const STARTUP = "Startup";
const RENDERING = "Rendering";

const FAST_FR = "Rapide";
const RELIABLE_FR = "Fiable";

/** "a page declared as" for the "facts" page: an unordered list of `items`. */
function factsPageMarkdown(items: string[]): string {
	return `---
title: Facts
description: The facts page.
---

--"Facts

${items.map((item) => `- ${item}`).join("\n")}

"--
`;
}

/** "a page declared as" for the "steps" page: an ordered list. */
const STEPS_PAGE_MARKDOWN = `---
title: Steps
description: The steps page.
---

--"Steps

1. ${INSTALL}
2. ${CONFIGURE}
3. ${RUN}

"--
`;

/** "a page declared as" for the "faq" page: a list with a nested list. */
const FAQ_PAGE_MARKDOWN = `---
title: Faq
description: The faq page.
---

--"Faq

- ${FAST}
  - ${STARTUP}
  - ${RENDERING}

"--
`;

type PageWorkspace = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	pageFile: string;
};

/**
 * Creates a throwaway content + locales root pair for one slice 2A scenario
 * and points CONTENT_PATH at the temporary content root (same seam as
 * makeWorkspace, with an arbitrary "a page declared as" fixture page).
 */
function makePageWorkspace(pageName: string, markdown: string): PageWorkspace {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-lists-")));
	const workspace: PageWorkspace = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		pageFile: path.join(root, "content", pageName, "page.md"),
	};
	fs.mkdirSync(path.dirname(workspace.pageFile), { recursive: true });
	fs.mkdirSync(workspace.localesRoot, { recursive: true });
	fs.writeFileSync(workspace.pageFile, markdown, "utf-8");
	tempRoots.push(root);
	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(workspace.contentRoot);
	return workspace;
}

/** Given: the locale file of the page records these entries for the locale. */
function writePageLocaleFile(
	workspace: PageWorkspace,
	pageName: string,
	locale: string,
	entries: PoEntry[],
): void {
	const file = path.join(workspace.localesRoot, pageName, `${locale}.po`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, poText(entries), "utf-8");
}

// ---------------------------------------------------------------------------
// GraphQL seam
// ---------------------------------------------------------------------------

const CONTENT_FIELDS = /* GraphQL */ `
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

/** content(path, locale) — the signature the feature resolves: locale: SiteLocale. */
const LOCALIZED_CONTENT_QUERY = /* GraphQL */ `
	query LocalizedContent($locale: SiteLocale!) {
		content(path: "about", locale: $locale) {
			${CONTENT_FIELDS}
		}
	}
`;

const LOCALIZED_RAW_MARKDOWN_QUERY = /* GraphQL */ `
	query LocalizedRawMarkdown($locale: SiteLocale!) {
		content(path: "about", locale: $locale) {
			rawMarkdown
		}
	}
`;

/** content(path) with no explicit locale: resolution comes from the header or the default. */
const CONTENT_QUERY = /* GraphQL */ `
	query {
		content(path: "about") {
			${CONTENT_FIELDS}
		}
	}
`;

// ---------------------------------------------------------------------------
// Slice 2A GraphQL seam — pinned vocabulary (COL arbitrations, TK-58)
// ---------------------------------------------------------------------------

/**
 * The list element vocabulary the implementation must add to the Element
 * union: FiveListItemElement carries a listItem object with its list kind
 * (ListItemKind enum, UNORDERED | ORDERED), its 1-based position within its
 * own list in author order, its text, and the items of its sublist through
 * nestedItems (recursive FiveListItemElements; nested items never surface as
 * top-level section elements). Translation applies to listItem.text through
 * the item's own msgid, exactly like the other element texts.
 */
const ELEMENTS_WITH_LIST_ITEMS = /* GraphQL */ `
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
`;

const LIST_ELEMENTS_QUERY = /* GraphQL */ `
	query ListElements($path: String!, $locale: SiteLocale) {
		content(path: $path, locale: $locale) {
			sections {
				ComponentName
				elements {
					${ELEMENTS_WITH_LIST_ITEMS}
				}
			}
		}
	}
`;

const LIST_RAW_MARKDOWN_QUERY = /* GraphQL */ `
	query ListRawMarkdown($path: String!, $locale: SiteLocale!) {
		content(path: $path, locale: $locale) {
			rawMarkdown
		}
	}
`;

type HeadingElementDTO = { heading: { level: number; text: string } };
type ParagraphElementDTO = { paragraph: string };
type ElementDTO = HeadingElementDTO | ParagraphElementDTO;

type ContentDTO = {
	path: string;
	rawMarkdown: string;
	sections: { ComponentName: string; rawSection: string | null; elements: ElementDTO[] }[];
};

const server = new ApolloServer({ typeDefs, resolvers });

type QueryOptions = {
	variables?: Record<string, unknown>;
	/** Maps the business step "the reader's browser asks for the locale X". */
	acceptLanguage?: string;
};

/** Executes a query in-process and returns the single GraphQL result. */
async function runQuery(query: string, options: QueryOptions = {}) {
	const headers: Record<string, string> = {};
	if (options.acceptLanguage !== undefined) headers["accept-language"] = options.acceptLanguage;
	const contextValue: Record<string, unknown> = { req: { headers } };

	const response = await server.executeOperation(
		{ query, ...(options.variables === undefined ? {} : { variables: options.variables }) },
		{ contextValue },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	return response.body.singleResult;
}

function messagesOf(result: Awaited<ReturnType<typeof runQuery>>): string[] {
	return (result.errors ?? []).map((error) => error.message);
}

function contentOf(result: Awaited<ReturnType<typeof runQuery>>): ContentDTO | null {
	const data = result.data as { content?: ContentDTO } | null | undefined;
	return data?.content ?? null;
}

function rawMarkdownOf(result: Awaited<ReturnType<typeof runQuery>>): string | null {
	const data = result.data as { content?: { rawMarkdown?: string } } | null | undefined;
	return data?.content?.rawMarkdown ?? null;
}

/** Every heading text and paragraph string served in the structured view. */
function servedTexts(content: ContentDTO): string[] {
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			texts.push("heading" in element ? element.heading.text : element.paragraph);
		}
	}
	return texts;
}

function heroSection(content: ContentDTO): { rawSection: string | null; elements: ElementDTO[] } {
	return (
		content.sections.find((section) => section.ComponentName === "Hero") ?? {
			rawSection: null,
			elements: [],
		}
	);
}

type NestedListItemDTO = { listItem: { listKind: string; position: number; text: string } };
type ListItemDTO = {
	listKind: string;
	position: number;
	text: string;
	nestedItems: (NestedListItemDTO | null)[] | null;
};
type ListElementDTO = HeadingElementDTO | ParagraphElementDTO | { listItem: ListItemDTO };
type ListContentDTO = {
	sections: { ComponentName: string; elements: (ListElementDTO | null)[] }[];
};

function listContentOf(result: Awaited<ReturnType<typeof runQuery>>): ListContentDTO | null {
	const data = result.data as { content?: ListContentDTO } | null | undefined;
	return data?.content ?? null;
}

/** The non-null elements of the named section, in the served order. */
function sectionElementsOf(
	content: ListContentDTO,
	componentName: string,
): ListElementDTO[] | undefined {
	const section = content.sections.find((candidate) => candidate.ComponentName === componentName);
	if (section === undefined) return undefined;
	return section.elements.filter((element): element is ListElementDTO => element !== null);
}

/** True for the dedicated list item element type (COL arbitration 1). */
function isListItemElement(element: ListElementDTO): element is { listItem: ListItemDTO } {
	return "listItem" in element;
}

/** The served text of every element, in order; null for a non-list element. */
function elementTexts(elements: ListElementDTO[]): (string | null)[] {
	return elements.map((element) => (isListItemElement(element) ? element.listItem.text : null));
}

/** Only the list item elements, in order. */
function listItemsOf(elements: ListElementDTO[]): ListItemDTO[] {
	return elements.filter(isListItemElement).map((element) => element.listItem);
}

/** byte-for-byte source comparison: same UTF-8 bytes, in the same order. */
function expectIdenticalBytes(a: string, b: string, message: string): void {
	expect(Buffer.compare(Buffer.from(a, "utf-8"), Buffer.from(b, "utf-8")), message).toBe(0);
}

beforeAll(async () => {
	await server.start();
});

afterAll(async () => {
	await server.stop();
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
	vi.restoreAllMocks();
});

// Fresh temporary roots per scenario: makeWorkspace() is called in each test,
// the CONTENT_PATH spy is dropped by afterEach, the roots by afterAll.
afterEach(() => {
	vi.restoreAllMocks();
});

describe("Rule: The explicitly requested locale drives the translated read", () => {
	it("A page is served in an explicitly requested locale", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			result.errors,
			`content("about", "fr") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const texts = servedTexts(content as ContentDTO);
		// Then the translated text "Notre mission" is served for "Our Mission".
		expect(texts).toContain(MISSION_FR);
		expect(texts, "the source string must be replaced, not added to").not.toContain(MISSION);
	});

	it("The explicitly requested locale wins over the reader's browser preference", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		recordsTranslation(workspace, "cs", MISSION, MISSION_CS);
		writeLocaleFiles(workspace);

		// And the reader's browser asks for the locale "cs".
		const result = await runQuery(LOCALIZED_CONTENT_QUERY, {
			variables: { locale: "fr" },
			acceptLanguage: "cs",
		});
		expect(
			result.errors,
			`content("about", "fr") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const texts = servedTexts(content as ContentDTO);
		// Then the translated text "Notre mission" is served for "Our Mission".
		expect(texts).toContain(MISSION_FR);
		expect(texts, "the browser preference must not override the explicit locale").not.toContain(
			MISSION_CS,
		);
	});
});

describe("Rule: With no explicit locale, the reader's browser preference decides", () => {
	it("The browser preference serves the translated read", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "cs", MISSION, MISSION_CS);
		writeLocaleFiles(workspace);

		// When the content of the page "about" is queried, the reader's browser
		// asking for the locale "cs".
		const result = await runQuery(CONTENT_QUERY, { acceptLanguage: "cs" });
		expect(
			result.errors,
			`content("about") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const texts = servedTexts(content as ContentDTO);
		// Then the translated text "Naše mise" is served for "Our Mission".
		expect(texts, "the browser preference must drive the translated read").toContain(MISSION_CS);
		expect(texts).not.toContain(MISSION);
	});

	it("A browser preference without any supported locale falls back to the default locale", async () => {
		// GREEN guard rail (COL arbitration 1): an unsupported Accept-Language
		// never fails the query; resolution moves on to the default locale.
		// Already conforming today (nothing translates, nothing errors), kept
		// unweakened so the fix must preserve it.
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		// And the reader's browser asks for the locale "de".
		const result = await runQuery(CONTENT_QUERY, { acceptLanguage: "de" });
		// Then the page is served in the default locale "en": the source text,
		// never an error, and never another locale's translation.
		expect(
			result.errors,
			`content("about") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const texts = servedTexts(content as ContentDTO);
		expect(texts).toContain(MISSION);
		expect(
			texts,
			"the fallback must be the default locale, not the first translated one",
		).not.toContain(MISSION_FR);
	});
});

describe("Rule: A locale outside the configured set fails the query explicitly", () => {
	it("Requesting a locale the app was not configured with", async () => {
		const workspace = makeWorkspace();
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "de" } });

		// Then the query fails with an error naming the locale "de" as unsupported.
		expect(result.errors, 'content("about", "de") must fail').toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must name the rejected locale: ${message}`).toContain('"de"');
		expect(
			message,
			`the error must state the locale is not supported by the app: ${message}`,
		).toMatch(/unsupported|not supported|does not exist/i);
		expect(contentOf(result), "no content may be served for a rejected locale").toBeNull();
		for (const single of messagesOf(result)) {
			expect(single, `error must not leak a filesystem path: ${single}`).not.toMatch(
				ABSOLUTE_PATH_PATTERN,
			);
		}
	});
});

describe("Rule: The verbatim source is never translated", () => {
	for (const locale of ["en", "fr"]) {
		it(`rawMarkdown is served untouched whatever the requested locale (${locale})`, async () => {
			const workspace = makeWorkspace();
			recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
			writeLocaleFiles(workspace);

			const result = await runQuery(LOCALIZED_RAW_MARKDOWN_QUERY, { variables: { locale } });
			expect(
				result.errors,
				`the raw markdown of "about" in "${locale}" must not fail: ${messagesOf(result).join("; ")}`,
			).toBeUndefined();

			// Then the source is served exactly as it is on disk, byte for byte,
			// the translation never substituted.
			const rawMarkdown = rawMarkdownOf(result);
			expect(rawMarkdown, "the raw markdown must be served").not.toBeNull();
			const onDisk = fs.readFileSync(workspace.aboutFile, "utf-8");
			expectIdenticalBytes(rawMarkdown as string, onDisk, "rawMarkdown must match the disk bytes");
			expect(rawMarkdown as string).not.toContain(MISSION_FR);
		});
	}

	it("Every locale receives the very same source bytes", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		const english = await runQuery(LOCALIZED_RAW_MARKDOWN_QUERY, { variables: { locale: "en" } });
		expect(
			english.errors,
			`raw markdown in "en" must not fail: ${messagesOf(english).join("; ")}`,
		).toBeUndefined();
		const french = await runQuery(LOCALIZED_RAW_MARKDOWN_QUERY, { variables: { locale: "fr" } });
		expect(
			french.errors,
			`raw markdown in "fr" must not fail: ${messagesOf(french).join("; ")}`,
		).toBeUndefined();

		// Then both queries serve the identical source, byte for byte.
		const englishRaw = rawMarkdownOf(english);
		const frenchRaw = rawMarkdownOf(french);
		expect(englishRaw, "the en raw markdown must be served").not.toBeNull();
		expect(frenchRaw, "the fr raw markdown must be served").not.toBeNull();
		expectIdenticalBytes(
			englishRaw as string,
			frenchRaw as string,
			"every locale must receive the very same source bytes",
		);
	});
});

describe("Rule: Translations are applied to the structured view", () => {
	it("A section's raw section carries the translations", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			result.errors,
			`the sections of "about" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		// Then the raw section holding "Our Mission" reads "Notre mission" instead.
		const hero = heroSection(content as ContentDTO);
		expect(hero.rawSection, "the Hero section must carry its raw section").not.toBeNull();
		expect(hero.rawSection as string).toContain(MISSION_FR);
		expect(
			hero.rawSection as string,
			"the source string must be replaced, not added to",
		).not.toContain(MISSION);
	});

	it("A translated heading keeps its level", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", COMPANY_HEADING, COMPANY_HEADING_FR);
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			result.errors,
			`the elements of "about" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = heroSection(content as ContentDTO).elements;
		// Then the element of the source heading comes back as a heading of
		// level 1 titled "Notre entreprise": same level, translated text.
		expect(elements).toEqual(
			expect.arrayContaining([{ heading: { level: 1, text: COMPANY_HEADING_FR } }]),
		);
		const headingTexts = elements.map((element) =>
			"heading" in element ? element.heading.text : null,
		);
		expect(headingTexts, "the source heading must be replaced, not added to").not.toContain(
			COMPANY_HEADING,
		);
	});

	it("A translated paragraph comes back as its translated text", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", TEAM_PARAGRAPH, TEAM_PARAGRAPH_FR);
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			result.errors,
			`the elements of "about" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = heroSection(content as ContentDTO).elements;
		// Then the element of the source paragraph comes back reading its
		// French translation.
		expect(elements).toEqual(expect.arrayContaining([{ paragraph: TEAM_PARAGRAPH_FR }]));
		const paragraphTexts = elements.map((element) =>
			"paragraph" in element ? element.paragraph : null,
		);
		expect(paragraphTexts, "the source paragraph must be replaced, not added to").not.toContain(
			TEAM_PARAGRAPH,
		);
	});
});

describe("Rule: A missing translation falls back to the source text", () => {
	it("A string whose translation is empty serves the source text", async () => {
		const workspace = makeWorkspace();
		// And the locale file for "fr" records the msgid with an empty msgstr.
		recordsTranslation(workspace, "fr", TEAM, "");
		writeLocaleFiles(workspace);

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		// And the query succeeds without an error.
		expect(
			result.errors,
			`content("about", "fr") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		// Then the original text "Our Team" is served for that string.
		expect(servedTexts(content as ContentDTO)).toContain(TEAM);
	});

	it("A string absent from the locale file serves the source text", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		// And no locale file of the "about" page records "Careers".
		for (const locale of CONFIGURED_LOCALES) {
			const file = aboutLocaleFile(workspace, locale);
			if (fs.existsSync(file)) {
				expect(fs.readFileSync(file, "utf-8")).not.toContain(`msgid "${CAREERS}"`);
			}
		}

		const result = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		// And the query succeeds without an error.
		expect(
			result.errors,
			`content("about", "fr") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = contentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		// Then the original text "Careers" is served for that string.
		expect(servedTexts(content as ContentDTO)).toContain(CAREERS);
	});
});

describe("Rule: The translated read stays live and coherent per page, file state and locale", () => {
	it("A translation edited on disk is served without a redeploy", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		writeLocaleFiles(workspace);

		// And the content of the page "about" has been queried in the locale "fr".
		const first = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			first.errors,
			`content("about", "fr") must not fail: ${messagesOf(first).join("; ")}`,
		).toBeUndefined();
		expect(servedTexts(contentOf(first) as ContentDTO)).toContain(MISSION_FR);

		// When the locale file for "fr" is edited on disk to record "Notre cause".
		fs.writeFileSync(
			aboutLocaleFile(workspace, "fr"),
			poText([{ msgid: MISSION, msgstr: MISSION_FR_EDITED }]),
			"utf-8",
		);

		// And the content is queried in "fr" again — no restart, no redeploy.
		const second = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			second.errors,
			`content("about", "fr") must not fail: ${messagesOf(second).join("; ")}`,
		).toBeUndefined();

		// Then the translated text "Notre cause" is served for "Our Mission".
		const texts = servedTexts(contentOf(second) as ContentDTO);
		expect(texts).toContain(MISSION_FR_EDITED);
		expect(texts, "the stale translation must not be served after the disk edit").not.toContain(
			MISSION_FR,
		);
	});

	it("Serving one locale never alters the translated read of another", async () => {
		const workspace = makeWorkspace();
		recordsTranslation(workspace, "fr", MISSION, MISSION_FR);
		recordsTranslation(workspace, "cs", MISSION, MISSION_CS);
		writeLocaleFiles(workspace);

		const french = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			french.errors,
			`content("about", "fr") must not fail: ${messagesOf(french).join("; ")}`,
		).toBeUndefined();
		expect(servedTexts(contentOf(french) as ContentDTO)).toContain(MISSION_FR);

		// And the content of the page "about" is queried in the locale "cs".
		const czech = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "cs" } });
		expect(
			czech.errors,
			`content("about", "cs") must not fail: ${messagesOf(czech).join("; ")}`,
		).toBeUndefined();
		expect(servedTexts(contentOf(czech) as ContentDTO)).toContain(MISSION_CS);

		// And the content of the page "about" is queried in the locale "fr" again.
		const frenchAgain = await runQuery(LOCALIZED_CONTENT_QUERY, { variables: { locale: "fr" } });
		expect(
			frenchAgain.errors,
			`content("about", "fr") must not fail: ${messagesOf(frenchAgain).join("; ")}`,
		).toBeUndefined();

		// Then the translated text "Notre mission" is served for "Our Mission".
		const texts = servedTexts(contentOf(frenchAgain) as ContentDTO);
		expect(texts).toContain(MISSION_FR);
		expect(texts, "serving cs must not leak into the fr read").not.toContain(MISSION_CS);
	});
});

// ---------------------------------------------------------------------------
// Slice 2A: lists in the translated structured view (TK-58).
// One test per Gherkin scenario, red because list items are not exposed in
// the structured view (and not translated), never because of the seams.
// ---------------------------------------------------------------------------

describe("Rule: List items are elements of the structured view", () => {
	it("The items of an unordered list come back as elements, in order", async () => {
		makePageWorkspace("facts", factsPageMarkdown([FAST, RELIABLE, FLEXIBLE]));

		// When the elements of the "Facts" section of the page "facts" are queried.
		const result = await runQuery(LIST_ELEMENTS_QUERY, { variables: { path: "facts" } });
		expect(
			result.errors,
			`the elements of "facts" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Facts");
		expect(elements, 'the "Facts" section must be served').toBeDefined();

		// Then the elements are, in order, the three list items.
		expect(
			elementTexts(elements as ListElementDTO[]),
			"the three items must be served as elements, in author order, and nothing else",
		).toEqual([FAST, RELIABLE, FLEXIBLE]);

		// And the three items come back as part of an unordered list.
		expect(
			listItemsOf(elements as ListElementDTO[]).map((item) => item.listKind),
			"every item must be served as part of an unordered list",
		).toEqual(["UNORDERED", "UNORDERED", "UNORDERED"]);
	});

	it("The items of an ordered list keep their positions", async () => {
		makePageWorkspace("steps", STEPS_PAGE_MARKDOWN);

		const result = await runQuery(LIST_ELEMENTS_QUERY, { variables: { path: "steps" } });
		expect(
			result.errors,
			`the elements of "steps" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Steps");
		expect(elements, 'the "Steps" section must be served').toBeDefined();
		const items = listItemsOf(elements as ListElementDTO[]);

		// Then the first/second/third list item reads Install/Configure/Run,
		// in author order with its 1-based position carried.
		expect(
			items.map((item) => item.text),
			"the three items must come back in order",
		).toEqual([INSTALL, CONFIGURE, RUN]);
		expect(
			items.map((item) => item.position),
			"every item must carry its position within the list",
		).toEqual([1, 2, 3]);

		// And the items come back as part of an ordered list.
		expect(
			items.map((item) => item.listKind),
			"every item must be served as part of an ordered list",
		).toEqual(["ORDERED", "ORDERED", "ORDERED"]);
	});

	it("A nested list stays under the item that contains it", async () => {
		makePageWorkspace("faq", FAQ_PAGE_MARKDOWN);

		const result = await runQuery(LIST_ELEMENTS_QUERY, { variables: { path: "faq" } });
		expect(
			result.errors,
			`the elements of "faq" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Faq");
		expect(elements, 'the "Faq" section must be served').toBeDefined();

		// Then the list item "Fast" comes back carrying a nested list whose
		// items, in order, read "Startup" then "Rendering".
		const fast = listItemsOf(elements as ListElementDTO[]).find((item) => item.text === FAST);
		expect(fast, `the list item "${FAST}" must come back carrying its nested list`).toBeDefined();
		const nested = (fast?.nestedItems ?? []).filter((entry) => entry !== null);
		expect(
			nested.map((entry) => entry.listItem.text),
			"the nested items must read Startup then Rendering, in order",
		).toEqual([STARTUP, RENDERING]);

		// And no nested item is served as a top-level item of the "Faq" section.
		expect(
			elementTexts(elements as ListElementDTO[]),
			"nested items must never surface as top-level elements",
		).toEqual([FAST]);
	});
});

describe("Rule: A list item is translated through its own msgid", () => {
	it("A list item with a recorded translation serves its translated text", async () => {
		const workspace = makePageWorkspace("facts", factsPageMarkdown([FAST, RELIABLE]));
		// Given the "fr" locale file records "Rapide" for "Fast" and "Fiable" for "Reliable".
		writePageLocaleFile(workspace, "facts", "fr", [
			{ msgid: FAST, msgstr: FAST_FR },
			{ msgid: RELIABLE, msgstr: RELIABLE_FR },
		]);

		const result = await runQuery(LIST_ELEMENTS_QUERY, {
			variables: { path: "facts", locale: "fr" },
		});
		expect(
			result.errors,
			`the elements of "facts" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Facts");
		expect(elements, 'the "Facts" section must be served').toBeDefined();

		// Then each item element comes back reading its own translation,
		// through its own msgid, in order.
		expect(
			elementTexts(elements as ListElementDTO[]),
			"each item must be translated on its own key",
		).toEqual([FAST_FR, RELIABLE_FR]);
	});

	it("A list item whose translation is empty serves the source text of the item", async () => {
		const workspace = makePageWorkspace("facts", factsPageMarkdown([FAST, RELIABLE]));
		// Given the "fr" locale file records the msgid "Fast" with an empty msgstr.
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: FAST, msgstr: "" }]);

		const result = await runQuery(LIST_ELEMENTS_QUERY, {
			variables: { path: "facts", locale: "fr" },
		});
		// And the query succeeds without an error.
		expect(
			result.errors,
			`the elements of "facts" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Facts");
		expect(elements, 'the "Facts" section must be served').toBeDefined();

		// Then the item with the empty msgstr serves its source text, never
		// an empty string.
		expect(
			elementTexts(elements as ListElementDTO[]),
			"empty msgstr must fall back to the item source text",
		).toEqual([FAST, RELIABLE]);
	});

	it("A list item absent from the locale file serves the source text of the item", async () => {
		const workspace = makePageWorkspace("facts", factsPageMarkdown([FAST, RELIABLE]));
		// Given the "fr" locale file records "Fiable" for "Reliable"...
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: RELIABLE, msgstr: RELIABLE_FR }]);
		// ...and no locale file of the page records "Fast".
		for (const locale of CONFIGURED_LOCALES) {
			const file = path.join(workspace.localesRoot, "facts", `${locale}.po`);
			if (fs.existsSync(file)) {
				expect(fs.readFileSync(file, "utf-8")).not.toContain(`msgid "${FAST}"`);
			}
		}

		const result = await runQuery(LIST_ELEMENTS_QUERY, {
			variables: { path: "facts", locale: "fr" },
		});
		// And the query succeeds without an error.
		expect(
			result.errors,
			`the elements of "facts" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		const content = listContentOf(result);
		expect(content, "the content must be served").not.toBeNull();
		const elements = sectionElementsOf(content as ListContentDTO, "Facts");
		expect(elements, 'the "Facts" section must be served').toBeDefined();

		// Then the absent item serves its source text, the recorded one its
		// translation: item-by-item granularity, never all-or-nothing.
		expect(
			elementTexts(elements as ListElementDTO[]),
			"a missing msgid falls back per item only",
		).toEqual([FAST, RELIABLE_FR]);
	});

	it("A nested list records its sub-items as separate msgids, not the list itself", () => {
		// DRY coherence guard rail against the maintenance pass already in
		// place (features/locale-files-maintenance.feature): the translated
		// read must use these same keys, one msgid per item including the
		// nested ones, never the sublist as a whole.
		const workspace = makePageWorkspace("faq", FAQ_PAGE_MARKDOWN);

		// And the locale files of the "faq" page were created by the maintenance pass.
		maintainLocaleFiles({
			contentRoot: workspace.contentRoot,
			localesRoot: workspace.localesRoot,
			locales: CONFIGURED_LOCALES,
		});

		// When the locale file of the "faq" page for the locale "fr" is inspected.
		const file = path.join(workspace.localesRoot, "faq", "fr.po");
		expect(fs.existsSync(file), "the maintenance pass must create the faq fr locale file").toBe(
			true,
		);
		const msgids = PoFile.parse(fs.readFileSync(file, "utf-8"))
			.entries.map((entry) => entry.msgid)
			.filter((msgid) => msgid !== "");

		// Then it records one msgid each for "Fast", "Startup" and "Rendering"...
		expect(msgids, "one msgid per list item, nested items included, in reading order").toEqual([
			FAST,
			STARTUP,
			RENDERING,
		]);
		// ...and no msgid records the nested list as a whole.
		const wholeList = msgids.find((msgid) => msgid.includes(FAST) && msgid.includes(STARTUP));
		expect(wholeList, "the nested list must never be recorded as a single msgid").toBeUndefined();
	});
});

describe("Rule: A page holding a list keeps its verbatim source untouched", () => {
	it("rawMarkdown keeps the list bytes untouched whatever the locale", async () => {
		const workspace = makePageWorkspace("faq", FAQ_PAGE_MARKDOWN);
		writePageLocaleFile(workspace, "faq", "fr", [{ msgid: FAST, msgstr: FAST_FR }]);

		// When the raw markdown of the page "faq" is queried in the locale "fr".
		const result = await runQuery(LIST_RAW_MARKDOWN_QUERY, {
			variables: { path: "faq", locale: "fr" },
		});
		expect(
			result.errors,
			`the raw markdown of "faq" in "fr" must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		// Then the source is served exactly as it is on disk, byte for byte...
		const rawMarkdown = rawMarkdownOf(result);
		expect(rawMarkdown, "the raw markdown must be served").not.toBeNull();
		const onDisk = fs.readFileSync(workspace.pageFile, "utf-8");
		expectIdenticalBytes(
			rawMarkdown as string,
			onDisk,
			"rawMarkdown must match the disk bytes, list markers included",
		);

		// ...list markers included, the translation never substituted.
		expect(rawMarkdown as string).toContain(`- ${FAST}`);
		expect(rawMarkdown as string).toContain(`  - ${STARTUP}`);
		expect(
			rawMarkdown as string,
			"the verbatim source must never carry a translation",
		).not.toContain(FAST_FR);
	});
});
