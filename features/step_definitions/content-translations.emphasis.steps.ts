/**
 * cucumber-js step definitions for the @emphasis scenarios of
 * features/content-translations.feature and features/locale-files-maintenance.feature
 * (TK-90, production chain v2 step 1: the executable specification of the
 * frozen emphasis-marker contract).
 *
 * Frozen contract: TK-85 round table synthesis §3 (decision log) and §7 (CEO
 * answers of 2026-12-15): canonical paired markers {em}…{/em} and
 * {strong}…{/strong} in msgid/msgstr; v1 scope is text/emphasis/strong
 * inline only; a malformed msgstr falls back to the source language in BOTH
 * views, never an error; a msgstr with zero pairs is valid; nesting is valid
 * with emphasis around strong as the canonical rendering; the maintenance
 * pass migrates flattened keys to marker keys with the msgstr carried over
 * and the machine comment
 * `# msgid updated automatically: emphasis markers added`, written exactly
 * once; collisions copy the legacy msgstr to every derived marker key.
 *
 * Seam — deliberately the same surface pinned by
 * content-translations.coherence.steps.ts (TK-78), so the BDD run and the
 * vitest mirrors probe the same real implementation:
 * - an in-process ApolloServer over the real typeDefs/resolvers
 *   (src/graphql/schemas.js + src/graphql/resolvers.js);
 * - FIVECMS_LOCALES set before the schema modules load (the SiteLocale enum
 *   is built at import time);
 * - every scenario gets a throwaway content + locales root pair behind the
 *   CONTENT_PATH getter of getContentsClass;
 * - "the app starts" runs the real maintenance pass (maintainLocaleFiles)
 *   over the fixture, and every .po assertion re-parses the file with the
 *   repo's own PoFile codec — never a substring scan of a raw file;
 * - every rawSection assertion RE-PARSES the served markdown (the
 *   coherence.steps.ts literal-text seam) and inspects the inline mdast
 *   nodes: which words carry emphasis is decided by structure, never by
 *   includes/substring on the served text;
 * - element views are read through their fields; the additive inline-marks
 *   projection (round table decision 7: full flat text plus
 *   marks: [{style, start, end}] in code points) is queried explicitly —
 *   the field is not in the schema yet, so those assertions are red until
 *   phase 3 of the plan lands, on the missing capability, not on the harness.
 *
 * Expected state against staging b199753: the whole cluster is RED by design
 * (marker extraction, migration, marker substitution and the elements
 * projection all land later in the chain). The steps must compile and be
 * clean; the five frozen @coherence scenarios and their step file are
 * untouched (lock-guard policy — new steps live in this new file only).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { After, AfterAll, Before, Given, Then, When } from "@cucumber/cucumber";
import type { Parent, RootContent } from "mdast";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../src/lib/utils/getContents.js";
import { nodeText } from "../../src/lib/utils/mdastText.js";
import { isComponentMarker } from "../../src/lib/utils/componentMarkers.js";
import { maintainLocaleFiles } from "../../src/lib/utils/maintainLocaleFiles.js";
import { configuredLocales } from "../../src/lib/utils/configuredLocales.js";
import { PoFile } from "../../src/lib/utils/poFile.js";

// Background: FIVECMS_LOCALES="en,fr,cs", "en" default (first declared) —
// set before the schema/resolver modules below are imported.
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../../src/graphql/schemas.js");
const { resolvers } = await import("../../src/graphql/resolvers.js");

/** The exact machine comment a migrated .po entry must carry, once. */
const MIGRATION_COMMENT = "# msgid updated automatically: emphasis markers added";

/** The canonical marker tokens, and the styles they map to. */
const MARKER_TOKENS = ["{em}", "{/em}", "{strong}", "{/strong}"];

const markdownProcessor = unified().use(remarkParse);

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

type Fixture = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	/** The section bodies authored per page, as written on disk. */
	authoredBodies: Map<string, string>;
	/** Given-step translations recorded per "<page>/<locale>", flushed on query. */
	pending: Map<string, { msgid: string; msgstr: string }[]>;
	/** Every .po file content captured just before the last maintenance pass. */
	poSnapshot: Map<string, string> | null;
};

let fixture: Fixture | null = null;

function activeFixture(): Fixture {
	if (fixture === null) throw new Error("No scenario fixture is active.");
	return fixture;
}

const tempRoots: string[] = [];

Before(() => {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-bdd-emphasis-")));
	tempRoots.push(root);
	fixture = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		authoredBodies: new Map(),
		pending: new Map(),
		poSnapshot: null,
	};
	fs.mkdirSync(fixture.contentRoot, { recursive: true });
	fs.mkdirSync(fixture.localesRoot, { recursive: true });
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

function localeFile(pageName: string, locale: string): string {
	return path.join(activeFixture().localesRoot, pageName, `${locale}.po`);
}

/** Writes the fixture page: frontmatter plus the given section body. */
function writePageFile(pageName: string, body: string): void {
	const active = activeFixture();
	const file = path.join(active.contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	const markdown = `---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${body.trim()}\n`;
	fs.writeFileSync(file, markdown, "utf-8");
}

// ---------------------------------------------------------------------------
// Given steps — authoring, locale files, Backgrounds
// ---------------------------------------------------------------------------

/** Given: the page body is exactly the docstring (sections as authored). */
Given(/^the page "([^"]+)" is authored with:$/, (pageName: string, body: string) => {
	writePageFile(pageName, body);
	activeFixture().authoredBodies.set(pageName, body);
});

/** Given: a one-paragraph page inside the named component section. */
Given(
	/^the "([^"]+)" page has a "([^"]+)" section holding the paragraph "([^"]+)"$/,
	(pageName: string, sectionName: string, paragraph: string) => {
		const body = `--"${sectionName}\n\n${paragraph}\n\n"--`;
		writePageFile(pageName, body);
		activeFixture().authoredBodies.set(pageName, body);
	},
);

/** Given (maintenance): the page is authored with exactly one paragraph. */
Given(/^the "([^"]+)" page presents the paragraph "([^"]+)"$/, (pageName: string, para: string) => {
	writePageFile(pageName, para);
});

/** Given (maintenance): the page is authored with exactly two paragraphs. */
Given(
	/^the "([^"]+)" page presents the paragraphs "([^"]+)" and "([^"]+)"$/,
	(pageName: string, first: string, second: string) => {
		writePageFile(pageName, `${first}\n\n${second}`);
	},
);

/** Given (maintenance Background): a home page and an "about" page exist. */
Given(/^the content root contains a home page and an "about" page$/, () => {
	const active = activeFixture();
	fs.writeFileSync(path.join(active.contentRoot, "page.md"), "---\ntitle: Home\n---\n\nHome.\n", "utf-8");
	writePageFile("about", "Our Mission.");
});

/** Background (content-translations): the locale configuration seam. */
Given(
	/^the app is configured with the locales "en", "fr" and "cs", "en" being the default locale$/,
	() => {
		// The configuration is the FIVECMS_LOCALES env set before the schema
		// loads; nothing else is observable at the business seam.
	},
);

/** Background (locale-files-maintenance): the same configuration seam. */
Given(/^the app is configured with the locales "en", "fr" and "cs"$/, () => {
	// Same seam as above: the env variable is the configuration.
});

function recordPending(pageName: string, locale: string, msgid: string, msgstr: string): void {
	const key = `${pageName}/${locale}`;
	const entries = activeFixture().pending.get(key) ?? [];
	entries.push({ msgid, msgstr });
	activeFixture().pending.set(key, entries);
}

/** Given: the locale file will record a translation for a (marker) msgid. */
Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" records the translation "([^"]+)" for the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		recordPending(pageName, locale, msgid, msgstr);
	},
);

function writeLocaleFile(pageName: string, locale: string, entries: { msgid: string; msgstr: string }[]): void {
	const file = localeFile(pageName, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, PoFile.serialize({ headerComments: [], entries }), "utf-8");
}

/** Given (maintenance): a legacy flattened entry already sits on disk. */
Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" already records the translation "([^"]+)" for the flattened msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		writeLocaleFile(pageName, locale, [{ msgid, msgstr }]);
	},
);

/** Given (maintenance): a marker-key entry already sits on disk. */
Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" already records the translation "([^"]+)" for the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		writeLocaleFile(pageName, locale, [{ msgid, msgstr }]);
	},
);

/** Given: the page has no locale file yet. */
Given(/^no locale file exists for the "([^"]+)" page$/, (pageName: string) => {
	const dir = path.join(activeFixture().localesRoot, pageName);
	if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) {
		throw new Error(`Locale files already exist for the "${pageName}" page.`);
	}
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
						}
					}
				}
			}
		}
	}
`;

/**
 * The additive inline-marks projection (round table decision 7): the element
 * carries its FULL flat text plus marks: [{style, start, end}] in code
 * points. The field lands with phase 3 of the chain — requesting it is part
 * of the contract, and its absence is exactly what turns these steps red.
 */
const MARKS_QUERY = /* GraphQL */ `
	query ParagraphMarks($path: String!, $locale: SiteLocale!) {
		content(path: $path, locale: $locale) {
			path
			sections {
				ComponentName
				elements {
					... on FiveParagraphElement {
						paragraph
						marks {
							style
							start
							end
						}
					}
				}
			}
		}
	}
`;

type MarkDTO = { style: string; start: number; end: number };
type ParagraphElementDTO = { paragraph: string };
type ElementDTO = ParagraphElementDTO | Record<string, never>;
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
		writeLocaleFile(pageName, locale, entries);
	}
	active.pending.clear();
}

async function execute(query: string, pageName: string, locale: string): Promise<LastQuery> {
	const response = await server.executeOperation(
		{ query, variables: { path: pageName, locale } },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	const result = response.body.singleResult;
	return {
		pageName,
		locale,
		errors: (result.errors ?? []).map((error) => error.message),
		content: (result.data as { content?: ContentDTO } | undefined)?.content ?? null,
	};
}

/** When: the structured view of the page is queried in the locale. */
When(
	/^the structured view of the page "([^"]+)" is queried in the locale "([^"]+)"$/,
	async (pageName: string, locale: string) => {
		flushLocaleFiles();
		lastQuery = await execute(SECTIONS_QUERY, pageName, locale);
	},
);

function requireLastQuery(): LastQuery {
	if (lastQuery === null) throw new Error("No content query has been executed yet.");
	return lastQuery;
}

function requireContent(): ContentDTO {
	const query = requireLastQuery();
	if (query.content === null) {
		throw new Error(`The content query failed: ${query.errors.join("; ") || "no content served"}`);
	}
	return query.content;
}

function sectionOf(name: string): SectionDTO {
	const content = requireContent();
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
// When the app starts — the real maintenance pass
// ---------------------------------------------------------------------------

function listPoFiles(root: string): string[] {
	const found: string[] = [];
	for (const entry of fs.readdirSync(root, { recursive: true })) {
		if (typeof entry !== "string") continue;
		if (entry.endsWith(".po")) found.push(path.join(root, entry));
	}
	return found;
}

async function appStarts(): Promise<void> {
	const active = activeFixture();
	const snapshot = new Map<string, string>();
	for (const file of listPoFiles(active.localesRoot)) {
		snapshot.set(file, fs.readFileSync(file, "utf-8"));
	}
	await Promise.resolve(maintainLocaleFiles({
		contentRoot: active.contentRoot,
		localesRoot: active.localesRoot,
		locales: configuredLocales(),
	}));
	active.poSnapshot = snapshot;
}

/** When: the startup maintenance pass runs over the fixture. */
When(/^the app starts$/, async () => {
	await appStarts();
});

/** When: a second startup, to pin migration idempotence. */
When(/^the app starts again$/, async () => {
	await appStarts();
});

// ---------------------------------------------------------------------------
// Structural reading of a served raw section
// ---------------------------------------------------------------------------

type InlineMarks = {
	emphasisTexts: string[];
	strongTexts: string[];
	allTextNodeValues: string[];
	plainTextNodeValues: string[];
};

function collectInline(root: RootContent[], marks: InlineMarks, insideMark: boolean): void {
	for (const node of root) {
		if (node.type === "emphasis") {
			marks.emphasisTexts.push(nodeText(node));
			collectInline(node.children as RootContent[], marks, true);
			continue;
		}
		if (node.type === "strong") {
			marks.strongTexts.push(nodeText(node));
			collectInline(node.children as RootContent[], marks, true);
			continue;
		}
		if (node.type === "text") {
			marks.allTextNodeValues.push(node.value);
			if (!insideMark) marks.plainTextNodeValues.push(node.value);
			continue;
		}
		if ("children" in node) {
			collectInline((node as Parent).children as RootContent[], marks, insideMark);
		}
	}
}

function readRawSection(sectionName: string): { blocks: RootContent[]; inline: InlineMarks } {
	const raw = requireRawSection(sectionName);
	const parsed = markdownProcessor.parse(raw);
	const blocks = parsed.children as RootContent[];
	const inline: InlineMarks = {
		emphasisTexts: [],
		strongTexts: [],
		allTextNodeValues: [],
		plainTextNodeValues: [],
	};
	collectInline(blocks, inline, false);
	return { blocks, inline };
}

function describeRaw(sectionName: string): string {
	return `it reads:\n${requireRawSection(sectionName)}`;
}

/** A stable signature of the authored inline structure, for "unchanged". */
function inlineSignature(children: RootContent[]): string[] {
	return children.map((node) => {
		switch (node.type) {
			case "text":
				return `text(${node.value})`;
			case "emphasis":
				return `emphasis[${inlineSignature(node.children as RootContent[]).join(",")}]`;
			case "strong":
				return `strong[${inlineSignature(node.children as RootContent[]).join(",")}]`;
			case "break":
				return "break";
			case "link":
				return `link(${node.url})[${inlineSignature(node.children as RootContent[]).join(",")}]`;
			case "inlineCode":
				return `code(${node.value})`;
			case "html":
				return `html(${node.value})`;
			case "image":
				return `image(${node.url})`;
			default:
				return node.type;
		}
	});
}

function blockSignatures(blocks: RootContent[]): string[] {
	return blocks
		.filter((block) => !isComponentMarker(block))
		.map((block) => {
			const inner = "children" in block ? inlineSignature(block.children as RootContent[]) : [];
			return `${block.type}[${inner.join(",")}]`;
		});
}

/** The authored body of the page of the last query, minus component markers. */
function authoredBlockSignatures(): string[] {
	const query = requireLastQuery();
	const body = activeFixture().authoredBodies.get(query.pageName);
	if (body === undefined) {
		throw new Error(`The scenario never authored the page "${query.pageName}".`);
	}
	const parsed = markdownProcessor.parse(body);
	return blockSignatures(parsed.children as RootContent[]);
}

// ---------------------------------------------------------------------------
// Then steps — the raw section view (re-parsed, structural)
// ---------------------------------------------------------------------------

/** Then: the served raw section re-parses to one paragraph block. */
Then(
	/^the raw section of the "([^"]+)" section reads back as one paragraph$/,
	(sectionName: string) => {
		const { blocks } = readRawSection(sectionName);
		if (blocks.length !== 1 || blocks[0].type !== "paragraph") {
			throw new Error(
				`The "${sectionName}" raw section does not read back as one paragraph ` +
					`(${blocks.map((block) => block.type).join(", ") || "no blocks"}); ` +
					`${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: the served raw section re-parses to exactly two paragraph blocks. */
Then(
	/^the raw section of the "([^"]+)" section reads back as two paragraphs$/,
	(sectionName: string) => {
		const { blocks } = readRawSection(sectionName);
		if (blocks.length !== 2 || !blocks.every((block) => block.type === "paragraph")) {
			throw new Error(
				`The "${sectionName}" raw section does not read back as exactly two paragraphs ` +
					`(${blocks.map((block) => block.type).join(", ") || "no blocks"}); ` +
					`${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: exactly one emphasis span is served, on these words. */
Then(
	/^the raw section of the "([^"]+)" section emphasizes "([^"]+)"$/,
	(sectionName: string, phrase: string) => {
		const { inline } = readRawSection(sectionName);
		if (inline.emphasisTexts.length !== 1 || inline.emphasisTexts[0] !== phrase) {
			throw new Error(
				`The "${sectionName}" raw section does not emphasize "${phrase}" and nothing else: ` +
					`emphasis spans served: ${JSON.stringify(inline.emphasisTexts)}; ${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: exactly one strong span is served, on these words. */
Then(
	/^the raw section of the "([^"]+)" section puts the strong on "([^"]+)"$/,
	(sectionName: string, phrase: string) => {
		const { inline } = readRawSection(sectionName);
		if (inline.strongTexts.length !== 1 || inline.strongTexts[0] !== phrase) {
			throw new Error(
				`The "${sectionName}" raw section does not put the strong on "${phrase}" and nothing ` +
					`else: strong spans served: ${JSON.stringify(inline.strongTexts)}; ` +
					`${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: a strong span sits inside the named emphasis span. */
Then(
	/^the raw section of the "([^"]+)" section nests the strong "([^"]+)" inside the emphasis "([^"]+)"$/,
	(sectionName: string, strongPhrase: string, emphasisPhrase: string) => {
		const raw = requireRawSection(sectionName);
		const { blocks } = readRawSection(sectionName);
		const found = blocks.some((block) =>
			"children" in block
				? (block.children as RootContent[]).some(
						(node) =>
							node.type === "emphasis" &&
							nodeText(node) === emphasisPhrase &&
							(node.children as RootContent[]).some(
								(inner) => inner.type === "strong" && nodeText(inner) === strongPhrase,
							),
					)
				: false,
		);
		if (!found) {
			throw new Error(
				`The "${sectionName}" raw section does not nest the strong "${strongPhrase}" inside ` +
					`the emphasis "${emphasisPhrase}"; ${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: the served raw section carries no emphasis and no strong at all. */
Then(/^the raw section of the "([^"]+)" section carries no emphasis$/, (sectionName: string) => {
	const { inline } = readRawSection(sectionName);
	if (inline.emphasisTexts.length !== 0 || inline.strongTexts.length !== 0) {
		throw new Error(
			`The "${sectionName}" raw section carries emphasis it should not: ` +
				`${JSON.stringify(inline.emphasisTexts)} / ${JSON.stringify(inline.strongTexts)}; ` +
				`${describeRaw(sectionName)}`,
		);
	}
});

/** Then: these words are served outside any emphasis or strong span. */
Then(
	/^the raw section of the "([^"]+)" section holds "([^"]+)" as plain text$/,
	(sectionName: string, phrase: string) => {
		const { inline } = readRawSection(sectionName);
		if (!inline.plainTextNodeValues.some((value) => value.includes(phrase))) {
			throw new Error(
				`The "${sectionName}" raw section does not hold "${phrase}" as plain text: plain ` +
					`text nodes served: ${JSON.stringify(inline.plainTextNodeValues)}; ` +
					`${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: the raw section re-parses with the authored block structure. */
Then(
	/^the raw section of the "([^"]+)" section keeps the authored paragraph unchanged$/,
	(sectionName: string) => {
		const served = blockSignatures(readRawSection(sectionName).blocks);
		const authored = authoredBlockSignatures();
		if (served.join("\n") !== authored.join("\n")) {
			throw new Error(
				`The "${sectionName}" raw section does not serve the authored block unchanged: ` +
					`authored ${JSON.stringify(authored)}, served ${JSON.stringify(served)}; ` +
					`${describeRaw(sectionName)}`,
			);
		}
	},
);

/** Then: no marker token leaks into the served text as literal markup. */
Then(/^the raw section of the "([^"]+)" section serves no marker braces$/, (sectionName: string) => {
	const { inline } = readRawSection(sectionName);
	const leaked = inline.allTextNodeValues.filter((value) =>
		MARKER_TOKENS.some((token) => value.includes(token)),
	);
	if (leaked.length > 0) {
		throw new Error(
			`The "${sectionName}" raw section serves marker braces as text: ` +
				`${JSON.stringify(leaked)}; ${describeRaw(sectionName)}`,
		);
	}
});

// ---------------------------------------------------------------------------
// Then steps — the elements view
// ---------------------------------------------------------------------------

function paragraphElements(sectionName: string): ParagraphElementDTO[] {
	return sectionOf(sectionName).elements.filter(
		(element): element is ParagraphElementDTO => "paragraph" in element,
	);
}

function requireParagraphElement(sectionName: string, index: number): ParagraphElementDTO {
	const served = paragraphElements(sectionName);
	const element = served[index];
	if (element === undefined) {
		throw new Error(
			`The "${sectionName}" section serves ${served.length} paragraph element(s); the ` +
				`scenario expects at least ${index + 1}.`,
		);
	}
	return element;
}

/** Then: the (first) paragraph element carries this full translated text. */
Then(
	/^the paragraph element of the "([^"]+)" section reads "([^"]+)"$/,
	(sectionName: string, expected: string) => {
		const element = requireParagraphElement(sectionName, 0);
		if (element.paragraph !== expected) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section reads ` +
					`${JSON.stringify(element.paragraph)}, expected "${expected}".`,
			);
		}
	},
);

/** Then: the first paragraph element carries this full text. */
Then(
	/^the first paragraph element of the "([^"]+)" section reads "([^"]+)"$/,
	(sectionName: string, expected: string) => {
		const element = requireParagraphElement(sectionName, 0);
		if (element.paragraph !== expected) {
			throw new Error(
				`The first paragraph element of the "${sectionName}" section reads ` +
					`${JSON.stringify(element.paragraph)}, expected "${expected}".`,
			);
		}
	},
);

/** Then: the second paragraph element carries this full text. */
Then(
	/^the second paragraph element of the "([^"]+)" section reads "([^"]+)"$/,
	(sectionName: string, expected: string) => {
		const element = requireParagraphElement(sectionName, 1);
		if (element.paragraph !== expected) {
			throw new Error(
				`The second paragraph element of the "${sectionName}" section reads ` +
					`${JSON.stringify(element.paragraph)}, expected "${expected}".`,
			);
		}
	},
);

type MarkedParagraph = { paragraph: string; marks: MarkDTO[] | null };

/** Runs the additive marks projection query for the last page and locale. */
async function queryParagraphMarks(sectionName: string): Promise<MarkedParagraph[]> {
	const query = requireLastQuery();
	const result = await execute(MARKS_QUERY, query.pageName, query.locale);
	if (result.content === null) {
		throw new Error(
			`The paragraph-marks query failed: ${result.errors.join("; ") || "no content served"}.`,
		);
	}
	const section = result.content.sections.find((candidate) => candidate.ComponentName === sectionName);
	if (section === undefined) {
		throw new Error(`No section named "${sectionName}" is served by the marks query.`);
	}
	const marked: MarkedParagraph[] = [];
	for (const element of section.elements) {
		if (!("paragraph" in element)) continue;
		const withMarks = element as ParagraphElementDTO & { marks?: MarkDTO[] };
		marked.push({ paragraph: withMarks.paragraph, marks: withMarks.marks ?? null });
	}
	return marked;
}

/** The words each mark covers, per style, in code-point slices. */
function markedWordsOf(element: MarkedParagraph, style: string): string[] {
	if (element.marks === null) {
		throw new Error(
			`The paragraph element of "${element.paragraph}" carries no marks projection at all — ` +
				`the additive inline-marks fields (decision 7) are not served yet.`,
		);
	}
	const chars = Array.from(element.paragraph);
	return element.marks
		.filter((mark) => mark.style === style)
		.map((mark) => chars.slice(mark.start, mark.end).join(""));
}

/** Then: the (first) paragraph element marks exactly this emphasis span. */
Then(
	/^the paragraph element of the "([^"]+)" section emphasizes "([^"]+)"$/,
	async (sectionName: string, phrase: string) => {
		await assertElementEmphasizes(sectionName, 0, phrase);
	},
);

/** Then: the paragraph element marks exactly this strong span. */
Then(
	/^the paragraph element of the "([^"]+)" section puts the strong on "([^"]+)"$/,
	async (sectionName: string, phrase: string) => {
		const [element] = await queryParagraphMarks(sectionName);
		if (element === undefined) {
			throw new Error(`The "${sectionName}" section serves no paragraph element to the marks query.`);
		}
		const strengthened = markedWordsOf(element, "strong");
		if (strengthened.length !== 1 || strengthened[0] !== phrase) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section does not put the strong on ` +
					`"${phrase}" and nothing else: strong marks cover ${JSON.stringify(strengthened)}.`,
			);
		}
	},
);

/** Then: the first paragraph element marks exactly this emphasis span. */
Then(
	/^the first paragraph element of the "([^"]+)" section emphasizes "([^"]+)"$/,
	async (sectionName: string, phrase: string) => {
		await assertElementEmphasizes(sectionName, 0, phrase);
	},
);

/** Then: the second paragraph element marks exactly this emphasis span. */
Then(
	/^the second paragraph element of the "([^"]+)" section emphasizes "([^"]+)"$/,
	async (sectionName: string, phrase: string) => {
		await assertElementEmphasizes(sectionName, 1, phrase);
	},
);

async function assertElementEmphasizes(sectionName: string, index: number, phrase: string): Promise<void> {
	const marked = await queryParagraphMarks(sectionName);
	const element = marked[index];
	if (element === undefined) {
		throw new Error(
			`The "${sectionName}" section serves ${marked.length} paragraph element(s) to the ` +
				`marks query; the scenario expects at least ${index + 1}.`,
		);
	}
	const emphasized = markedWordsOf(element, "emphasis");
	if (emphasized.length !== 1 || emphasized[0] !== phrase) {
		throw new Error(
			`The paragraph element at position ${index + 1} of the "${sectionName}" section does ` +
				`not emphasize "${phrase}" and nothing else: emphasis marks cover ` +
				`${JSON.stringify(emphasized)}.`,
		);
	}
}

/** Then: the paragraph element carries no inline marks at all. */
Then(
	/^the paragraph element of the "([^"]+)" section carries no emphasis$/,
	async (sectionName: string) => {
		const [element] = await queryParagraphMarks(sectionName);
		if (element === undefined) {
			throw new Error(`The "${sectionName}" section serves no paragraph element to the marks query.`);
		}
		if (element.marks === null) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section carries no marks projection ` +
					`at all — the additive inline-marks fields (decision 7) are not served yet.`,
			);
		}
		if (element.marks.length !== 0) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section carries marks it should ` +
					`not: ${JSON.stringify(element.marks)}.`,
			);
		}
	},
);

/** Then: no marker token leaks into the paragraph element's text. */
Then(
	/^the paragraph element of the "([^"]+)" section serves no marker braces$/,
	(sectionName: string) => {
		const element = requireParagraphElement(sectionName, 0);
		if (MARKER_TOKENS.some((token) => element.paragraph.includes(token))) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section serves marker braces as ` +
					`text: ${JSON.stringify(element.paragraph)}.`,
			);
		}
	},
);

/** Then: the two views of the section mark the same words. */
Then(
	/^the raw section and the paragraph element of the "([^"]+)" section put their marks on the same words$/,
	async (sectionName: string) => {
		const { inline } = readRawSection(sectionName);
		const rawSet = [
			...inline.emphasisTexts.map((text) => `emphasis:${text}`),
			...inline.strongTexts.map((text) => `strong:${text}`),
		].sort();
		const [element] = await queryParagraphMarks(sectionName);
		if (element === undefined) {
			throw new Error(`The "${sectionName}" section serves no paragraph element to the marks query.`);
		}
		if (element.marks === null) {
			throw new Error(
				`The paragraph element of the "${sectionName}" section carries no marks projection ` +
					`at all — the additive inline-marks fields (decision 7) are not served yet.`,
			);
		}
		const chars = Array.from(element.paragraph);
		const elementSet = element.marks
			.map((mark) => `${mark.style}:${chars.slice(mark.start, mark.end).join("")}`)
			.sort();
		if (rawSet.join(",") !== elementSet.join(",")) {
			throw new Error(
				`The two views of the "${sectionName}" section disagree on the marked words: raw ` +
					`section ${JSON.stringify(rawSet)}, elements ${JSON.stringify(elementSet)}.`,
			);
		}
	},
);

/** Then: the last content query succeeded without an error. */
Then(/^the query succeeds without an error$/, () => {
	const query = requireLastQuery();
	if (query.errors.length > 0) {
		throw new Error(`The query failed: ${query.errors.join("; ")}`);
	}
});

// ---------------------------------------------------------------------------
// Then steps — the .po files, parsed with the repo's own PoFile codec
// ---------------------------------------------------------------------------

function parseLocaleFile(pageName: string, locale: string) {
	const file = localeFile(pageName, locale);
	if (!fs.existsSync(file)) {
		throw new Error(`No locale file "${locale}.po" exists for the "${pageName}" page.`);
	}
	return PoFile.parse(fs.readFileSync(file, "utf-8"));
}

function requireEntry(pageName: string, locale: string, msgid: string) {
	const catalog = parseLocaleFile(pageName, locale);
	const entry = catalog.entries.find((candidate) => candidate.msgid === msgid);
	if (entry === undefined) {
		throw new Error(
			`The "${locale}" locale file of the "${pageName}" page records no entry for ` +
				`"${msgid}"; msgids on file: ${JSON.stringify(catalog.entries.map((e) => e.msgid))}.`,
		);
	}
	return entry;
}

/** Then: the file records this msgid. */
Then(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" records the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgid: string) => {
		requireEntry(pageName, locale, msgid);
	},
);

/** Then: the entry for this msgid has an empty msgstr. */
Then(
	/^the msgstr of "([^"]+)" in the locale file of the "([^"]+)" page for the locale "([^"]+)" is empty$/,
	(msgid: string, pageName: string, locale: string) => {
		const entry = requireEntry(pageName, locale, msgid);
		if (entry.msgstr !== "") {
			throw new Error(
				`The msgstr of "${msgid}" in the "${locale}" locale file of the "${pageName}" page ` +
					`is ${JSON.stringify(entry.msgstr)}, expected empty.`,
			);
		}
	},
);

/** Then: the entry for this msgid carries exactly this msgstr. */
Then(
	/^the msgstr of "([^"]+)" in the locale file of the "([^"]+)" page for the locale "([^"]+)" is "([^"]+)"$/,
	(msgid: string, pageName: string, locale: string, msgstr: string) => {
		const entry = requireEntry(pageName, locale, msgid);
		if (entry.msgstr !== msgstr) {
			throw new Error(
				`The msgstr of "${msgid}" in the "${locale}" locale file of the "${pageName}" page ` +
					`is ${JSON.stringify(entry.msgstr)}, expected ${JSON.stringify(msgstr)}.`,
			);
		}
	},
);

/** Then: the entry keeps its recorded msgstr through maintenance. */
Then(
	/^the entry for "([^"]+)" in the locale file of the "([^"]+)" page for the locale "([^"]+)" keeps the msgstr "([^"]+)"$/,
	(msgid: string, pageName: string, locale: string, msgstr: string) => {
		const entry = requireEntry(pageName, locale, msgid);
		if (entry.msgstr !== msgstr) {
			throw new Error(
				`The entry for "${msgid}" no longer keeps the msgstr ${JSON.stringify(msgstr)}: ` +
					`it is ${JSON.stringify(entry.msgstr)}.`,
			);
		}
	},
);

/** Then: the migration comment sits on the entry exactly once. */
Then(
	/^the entry for "([^"]+)" in the locale file of the "([^"]+)" page for the locale "([^"]+)" carries the comment "([^"]+)" exactly once$/,
	(msgid: string, pageName: string, locale: string, comment: string) => {
		const entry = requireEntry(pageName, locale, msgid);
		const occurrences = (entry.comments ?? []).filter((line) => line === comment).length;
		if (occurrences !== 1) {
			throw new Error(
				`The entry for "${msgid}" carries the comment ${JSON.stringify(comment)} ` +
					`${occurrences} time(s), expected exactly once; comments on file: ` +
					`${JSON.stringify(entry.comments ?? [])}.`,
			);
		}
	},
);

/** Then: no entry of the file carries the migration comment. */
Then(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" carries no migration comment$/,
	(pageName: string, locale: string) => {
		const catalog = parseLocaleFile(pageName, locale);
		const migrated = catalog.entries.filter((entry) =>
			(entry.comments ?? []).includes(MIGRATION_COMMENT),
		);
		if (migrated.length > 0) {
			throw new Error(
				`The "${locale}" locale file of the "${pageName}" page carries the migration ` +
					`comment on ${JSON.stringify(migrated.map((entry) => entry.msgid))}.`,
			);
		}
	},
);

/** Then: the file holds no entry for this msgid at all. */
Then(
	/^no entry of the locale file of the "([^"]+)" page for the locale "([^"]+)" records the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgid: string) => {
		const catalog = parseLocaleFile(pageName, locale);
		if (catalog.entries.some((entry) => entry.msgid === msgid)) {
			throw new Error(
				`The "${locale}" locale file of the "${pageName}" page still records "${msgid}".`,
			);
		}
	},
);

/** Then: this text appears in no msgid or msgstr of the page's files. */
Then(
	/^the text "([^"]+)" appears nowhere in the locale files of the "([^"]+)" page$/,
	(text: string, pageName: string) => {
		const dir = path.join(activeFixture().localesRoot, pageName);
		if (!fs.existsSync(dir)) return;
		for (const name of fs.readdirSync(dir)) {
			const catalog = PoFile.parse(fs.readFileSync(path.join(dir, name), "utf-8"));
			for (const entry of catalog.entries) {
				if (entry.msgid.includes(text) || entry.msgstr.includes(text)) {
					throw new Error(
						`"${text}" appears in the "${name}" locale file of the "${pageName}" page.` +
							` ${name} carries ${JSON.stringify([entry.msgid, entry.msgstr])}.`,
					);
				}
			}
		}
	},
);

/** Then: every .po file of the fixture matches its pre-start bytes. */
Then(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" is unchanged, byte for byte$/,
	(pageName: string, locale: string) => {
		const active = activeFixture();
		if (active.poSnapshot === null) {
			throw new Error("No maintenance pass has run yet: nothing to compare against.");
		}
		const file = localeFile(pageName, locale);
		const before = active.poSnapshot.get(file);
		if (before === undefined || !fs.existsSync(file)) {
			throw new Error(`The "${locale}" locale file of the "${pageName}" page is missing.`);
		}
		const after = fs.readFileSync(file, "utf-8");
		if (before !== after) {
			throw new Error(
				`The "${locale}" locale file of the "${pageName}" page changed since the previous ` +
					`start; it now reads:\n${after}`,
			);
		}
	},
);
