import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../lib/utils/getContents.js";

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
