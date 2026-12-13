/**
 * Vitest integration mirrors of the five frozen @coherence scenarios of
 * features/content-translations.feature (slice 3, TK-79 chain v2 step 2): one
 * test per new Gherkin scenario, named after it, driven through the same
 * in-process seam pinned by the TK-53/TK-58 suites and by Guy's cucumber-js
 * steps (features/step_definitions/content-translations.coherence.steps.ts):
 * real typeDefs/resolvers, a throwaway content + locales root pair per test,
 * the CONTENT_PATH getter rewired at the fixture.
 *
 * Expected state against staging 1d84d04 (mirrors the cucumber run, red on the
 * defect itself and never on the infrastructure):
 * - GREEN guard rails (whole-msgid fixtures hold today as they will under the
 *   frozen D implementation):
 *   "The raw section and the elements of a section tell the same story",
 *   "A section's raw section keeps untranslated strings in the source language";
 * - RED defect guards (the three defects the frozen contract closes):
 *   "A translation is replaced where it is content, nowhere else" — today's
 *   split/join rewrites "Fastest thing" into "Rapideest thing" in the raw
 *   section while the element stays source;
 *   "A string recorded for one section is not rewritten in another section's
 *   raw section" — the page-wide catalog contaminates the "Intro" raw section;
 *   "A msgstr holding markdown characters arrives escaped, never injected as
 *   syntax" — the msgstr syntax is injected verbatim instead of arriving as
 *   escaped literal text.
 *
 * The two guard rails are kept unweakened on purpose: they pin that the
 * coherent behavior of whole-msgid fixtures must survive the D rework.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { unified } from "unified";
import remarkParse from "remark-parse";
import { getContentsClass } from "../../lib/utils/getContents.js";
import { nodeText } from "../../lib/utils/mdastText.js";

// Background: FIVECMS_LOCALES="en,fr,cs", "en" default (first declared) — set
// before the schema/resolver modules load, exactly like the pinned seam.
const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { typeDefs } = await import("../schemas.js");
const { resolvers } = await import("../resolvers.js");

// ---------------------------------------------------------------------------
// Fixtures: "a page declared as" + locale file records, per scenario
// ---------------------------------------------------------------------------

type PoEntry = { msgid: string; msgstr: string };

type Workspace = {
	root: string;
	contentRoot: string;
	localesRoot: string;
};

const tempRoots: string[] = [];

/** Writes one page (frontmatter + the declared body) and rewires CONTENT_PATH. */
function makePageWorkspace(pageName: string, body: string): Workspace {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-coherence-")));
	const workspace: Workspace = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	const pageFile = path.join(workspace.contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(pageFile), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	fs.writeFileSync(
		pageFile,
		`---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${body.trim()}\n`,
		"utf-8",
	);
	tempRoots.push(root);
	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(workspace.contentRoot);
	return workspace;
}

function poText(entries: PoEntry[]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map((entry) => `msgid "${entry.msgid}"\nmsgstr "${entry.msgstr}"\n`),
	];
	return blocks.join("\n");
}

/** "the locale file of the page for the locale records these entries". */
function writePageLocaleFile(
	workspace: Workspace,
	pageName: string,
	locale: string,
	entries: PoEntry[],
): void {
	const file = path.join(workspace.localesRoot, pageName, `${locale}.po`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, poText(entries), "utf-8");
}

afterEach(() => {
	vi.restoreAllMocks();
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
});

// ---------------------------------------------------------------------------
// GraphQL seam — same query shape as the cucumber steps
// ---------------------------------------------------------------------------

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

const server = new ApolloServer({ typeDefs, resolvers });

type HeadingElementDTO = { heading: { level: number; text: string } };
type ParagraphElementDTO = { paragraph: string };
type ListItemElementDTO = { listItem: { listKind: string; position: number; text: string } };
type ElementDTO = HeadingElementDTO | ParagraphElementDTO | ListItemElementDTO;
type SectionDTO = { ComponentName: string; rawSection: string | null; elements: ElementDTO[] };
type ContentDTO = { path: string; sections: SectionDTO[] };

async function querySections(pageName: string, locale: string) {
	const response = await server.executeOperation(
		{ query: SECTIONS_QUERY, variables: { path: pageName, locale } },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") throw new Error("Expected a single GraphQL result.");
	return response.body.singleResult;
}

function servedContent(result: Awaited<ReturnType<typeof querySections>>): ContentDTO {
	const errors = (result.errors ?? []).map((error) => error.message);
	expect(errors, `the content query must succeed: ${errors.join("; ")}`).toEqual([]);
	const content = (result.data as { content?: ContentDTO } | undefined)?.content;
	expect(content, "the content must be served").not.toBeNull();
	return content as ContentDTO;
}

function sectionOf(content: ContentDTO, componentName: string): SectionDTO {
	const section = content.sections.find((candidate) => candidate.ComponentName === componentName);
	expect(
		section,
		`the "${componentName}" section must be served; sections: ${content.sections
			.map((candidate) => `"${candidate.ComponentName}"`)
			.join(", ")}`,
	).toBeDefined();
	return section as SectionDTO;
}

function rawSectionOf(content: ContentDTO, componentName: string): string {
	const raw = sectionOf(content, componentName).rawSection;
	expect(raw, `the "${componentName}" section must carry its raw section`).not.toBeNull();
	return raw as string;
}

function servedListItemTexts(content: ContentDTO): string[] {
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			if ("listItem" in element) texts.push(element.listItem.text);
		}
	}
	return texts;
}

function servedParagraphTexts(content: ContentDTO): string[] {
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			if ("paragraph" in element) texts.push(element.paragraph);
		}
	}
	return texts;
}

// ---------------------------------------------------------------------------
// Rule: Translations are applied to the structured view — coherence cluster
// ---------------------------------------------------------------------------

describe("Rule: Translations are applied to the structured view (coherence mirrors)", () => {
	it("The raw section and the elements of a section tell the same story", async () => {
		// GREEN guard rail today: whole-msgid fixtures are coherent as much
		// under the current post-processing as they will be under D.
		const workspace = makePageWorkspace("facts", `--"Facts\n\n- Fast\n- Reliable\n\n"--`);
		writePageLocaleFile(workspace, "facts", "fr", [
			{ msgid: "Fast", msgstr: "Rapide" },
			{ msgid: "Reliable", msgstr: "" },
		]);

		const content = servedContent(await querySections("facts", "fr"));
		const raw = rawSectionOf(content, "Facts");
		expect(raw, "the raw section carries the translation").toContain("Rapide");
		expect(raw, "the fallback string stays source in the raw section").toContain("Reliable");
		expect(servedListItemTexts(content), "both views tell the same story").toEqual([
			"Rapide",
			"Reliable",
		]);
	});

	it("A translation is replaced where it is content, nowhere else", async () => {
		// RED today on the word-boundary defect: split/join rewrites
		// "Fastest thing" into "Rapideest thing" in the raw section.
		const workspace = makePageWorkspace("facts", `--"Facts\n\n- Fast\n- Fastest thing\n\n"--`);
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: "Fast", msgstr: "Rapide" }]);

		const content = servedContent(await querySections("facts", "fr"));
		const raw = rawSectionOf(content, "Facts");
		expect(raw, "the recorded string is translated in the raw section").toContain("Rapide");
		expect(raw, "the longer source string must survive untouched").toContain("Fastest thing");
		expect(
			servedListItemTexts(content),
			"the elements view stays coherent with the raw section",
		).toEqual(["Rapide", "Fastest thing"]);
	});

	it("A string recorded for one section is not rewritten in another section's raw section", async () => {
		// RED today on the page-wide-catalog contamination: the "Intro" raw
		// section reads "Rapide cars win." while its element stays source.
		const workspace = makePageWorkspace(
			"facts",
			`--"Facts\n\n- Fast\n\n"--\n\n--"Intro\n\nFast cars win.\n\n"--`,
		);
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: "Fast", msgstr: "Rapide" }]);

		const content = servedContent(await querySections("facts", "fr"));
		expect(
			rawSectionOf(content, "Facts"),
			"the recorded section carries the translation",
		).toContain("Rapide");
		expect(
			rawSectionOf(content, "Intro"),
			"another section's raw section must stay in the source language",
		).toContain("Fast cars win.");
		expect(servedParagraphTexts(content), "the elements view already stays coherent here").toEqual([
			"Fast cars win.",
		]);
	});

	it("A msgstr holding markdown characters arrives escaped, never injected as syntax", async () => {
		// RED today on the syntax injection: the raw section reads back as an
		// item holding emphasis, not as the literal text the msgstr carries.
		const workspace = makePageWorkspace("facts", `--"Facts\n\n- Fast\n\n"--`);
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: "Fast", msgstr: "Not *so* fast" }]);

		const content = servedContent(await querySections("facts", "fr"));
		expect(servedListItemTexts(content), "the element carries the msgstr verbatim").toEqual([
			"Not *so* fast",
		]);

		// Frozen escape rule: re-read as markdown, the raw section still shows
		// the blocks the author wrote, holding the msgstr as literal text
		// (same seam as the cucumber Then step of the frozen scenario).
		const raw = rawSectionOf(content, "Facts");
		const root = unified().use(remarkParse).parse(raw);
		expect(root.children, "the author's single block must survive").toHaveLength(1);
		const block = root.children[0];
		expect(block.type, "the author's list block must survive").toBe("list");
		if (block.type === "list") {
			expect(block.children, "the author's single item must survive").toHaveLength(1);
			const itemText = nodeText(block.children[0]).trim();
			expect(
				itemText,
				`the raw section must hold "Not *so* fast" as literal text — read back, the item is ` +
					`"${itemText}": markdown characters were injected as syntax, not escaped; raw reads:\n${raw}`,
			).toBe("Not *so* fast");
		}
	});
});

// ---------------------------------------------------------------------------
// Rule: A missing translation falls back to the source text — coherence mirror
// ---------------------------------------------------------------------------

describe("Rule: A missing translation falls back to the source text (coherence mirror)", () => {
	it("A section's raw section keeps untranslated strings in the source language", async () => {
		// GREEN guard rail today: empty msgstr and absent msgid both leave the
		// raw section in the source language — the CEO answer of the TK-73
		// round table — and must keep doing so under D.
		const workspace = makePageWorkspace("facts", `--"Facts\n\n- Fast\n- Reliable\n\n"--`);
		writePageLocaleFile(workspace, "facts", "fr", [{ msgid: "Fast", msgstr: "" }]);
		// "Reliable" is absent from every locale file of the page by fixture
		// construction: the only file written is fr.po above.

		const content = servedContent(await querySections("facts", "fr"));
		const raw = rawSectionOf(content, "Facts");
		expect(raw, "empty msgstr: the raw section keeps the source string").toContain("Fast");
		expect(raw, "absent msgid: the raw section keeps the source string").toContain("Reliable");
		expect(servedListItemTexts(content), "both views stay coherent on the fallback").toEqual([
			"Fast",
			"Reliable",
		]);
	});
});
