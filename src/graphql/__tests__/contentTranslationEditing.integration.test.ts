import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ApolloServer } from "@apollo/server";
import { getContentsClass } from "../../lib/utils/getContents.js";
import { maintainLocaleFiles } from "../../lib/utils/maintainLocaleFiles.js";
import { PoFile } from "../../lib/utils/poFile.js";

/**
 * RED scenario tests for features/content-translation-editing.feature
 * (TK-63, slice 2B: the updateTranslation editing mutation).
 *
 * One test per Gherkin scenario (10 scenarios, 5 Rules), named after it and
 * grouped under one describe per Rule, plus one lock test for COL arbitration 1
 * (file drift: the msgid must be recorded in the TARGET locale's file). No
 * Cucumber runner: the .feature file is the living documentation (same
 * convention as the translations and locale-maintenance-wiring suites).
 *
 * Seams pinned for the implementation (Danny) - none of them is implemented
 * here; the tests depend on exactly these choices:
 * - Mutation shape: `updateTranslation(path: String!, locale: SiteLocale!,
 *   msgid: String!, msgstr: String!)` returning the updated entry with the
 *   fields `msgid`, `msgstr`, `locale` and `page`, exactly the shape the
 *   feature's architecture note resolves. The locale is always passed as a
 *   variable of type SiteLocale (the read side's enum is reused as the
 *   editing vocabulary).
 * - Token seam (COL arbitration 3): the environment variable is
 *   FIVECMS_EDITING_TOKEN, captured when the schema module loads (the same
 *   startup seam as FIVECMS_LOCALES / the SiteLocale enum). Without it, the
 *   mutation must NOT be in the schema at all: a mutation document is then
 *   rejected at the schema level, never through a runtime guard. With it, the
 *   mutation is exposed and every request must present the token.
 * - Token transport: the HTTP header `x-editing-token`; at this in-process
 *   Apollo seam the header is carried on the request context the standard
 *   Apollo integrations provide: contextValue.req.headers["x-editing-token"].
 *   This variable name and header are deliberately our choice, not the
 *   feature's; the tests only depend on this one seam.
 * - Error wording (COL arbitration 2): only the behavior is asserted - the
 *   error names the rejected msgid / locale / page, states the failure in
 *   words ("not recorded", "unsupported", "token missing/invalid"), leaks
 *   neither a filesystem path nor the configured token, and never creates an
 *   entry. No GraphQL error code family is pinned.
 * - Arbitration 1 (file drift): the mutation requires the msgid in the locale
 *   file being edited; a msgid recorded only in another locale file fails
 *   with the same "not recorded" error and is never created.
 * - Background configuration: FIVECMS_LOCALES="en,fr,cs", set in this module
 *   before the schema/resolver modules are imported (same as TK-53).
 * - Test fixtures: throwaway content + locales root pairs, CONTENT_PATH getter
 *   spied (same seam as contentTranslations.integration.test.ts), locale files
 *   at <tmp>/locales/<page>/<locale>.po (the localesRoot() derivation). No
 *   fixture ever touches src/data.
 *
 * Expected state against the current implementation (tip 54b687d): 11 RED,
 * 0 GREEN. Every red is caused by the missing feature - the schema has no
 * Mutation type at all, so a mutation request dies with
 * `Schema is not configured to execute mutation operation.` and
 * `__type(name: "Mutation")` introspects null:
 * - "An editor updates...", "An edited translation...", "Setting an empty
 *   msgstr...", "Comments and entry order..." and the two token-refusal
 *   scenarios fail on the failed mutation itself (no errors expected, or an
 *   error that never names the token);
 * - "Updating a msgid the page never recorded" and the arbitration-1 lock fail
 *   because the error never names the rejected msgid or the page;
 * - "Updating a translation on a page that does not exist" fails because the
 *   error never names "missing-page";
 * - "Updating a translation in a locale the app was not configured with" and
 *   "No editing token is configured, the mutation is not exposed" fail on the
 *   pinned exposure discriminator: with the token configured at startup, the
 *   schema must expose updateTranslation (today it exposes no Mutation type).
 * The locale scenario's discriminator guard is deliberate: without it the
 * request would die on the missing mutation and graphql-js' own enum coercion
 * would make the "de" assertions pass vacuously.
 */

// Matches two or more leading absolute path segments, as printed by fs errors.
const ABSOLUTE_PATH_PATTERN = /(?:^|[\s'"])(?:\/[^'"\\\s]+){2,}/;

// Background: the app is configured with the locales "en", "fr" and "cs",
// "en" being the default locale (first declared, TK-53 arbitration 2).
const CONFIGURED_LOCALES = ["en", "fr", "cs"];

// The pinned editing-token seam: FIVECMS_EDITING_TOKEN, set before the
// schema/resolver modules load so a startup-time exposure decision sees it.
const EDITING_TOKEN = "slice-2b-editing-token";

const previousLocalesEnv = process.env.FIVECMS_LOCALES;
const previousEditingTokenEnv = process.env.FIVECMS_EDITING_TOKEN;
process.env.FIVECMS_LOCALES = CONFIGURED_LOCALES.join(",");
process.env.FIVECMS_EDITING_TOKEN = EDITING_TOKEN;

const { typeDefs } = await import("../schemas.js");
const { resolvers } = await import("../resolvers.js");

/** The strings the fixture "about" page presents, in reading order. */
const MISSION = "Our Mission";
const TEAM = "Our Team";

const MISSION_FR = "Notre mission";
const MISSION_FR_EDITED = "Notre cause";
const TEAM_FR = "Notre équipe";
const UNRECORDED = "Join our team";
const REVIEWER_COMMENT = "# reviewed by the translator";

/** Fixture body: one "Hero" section presenting MISSION then TEAM, in order. */
const ABOUT_PAGE_MARKDOWN = `---
title: About
description: The about page.
---

--"Hero

### ${MISSION}

### ${TEAM}

"--
`;

type PoEntry = {
	msgid: string;
	msgstr: string;
};

type EditingWorkspace = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	aboutFile: string;
};

const tempRoots: string[] = [];

/**
 * Creates a throwaway content + locales root pair for one scenario and points
 * CONTENT_PATH at the temporary content root (the "about" page is the fixture
 * page of every scenario's Given/Background; same seam as makeWorkspace in
 * contentTranslations.integration.test.ts).
 */
function makeEditingWorkspace(): EditingWorkspace {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-editing-")));
	const workspace: EditingWorkspace = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		aboutFile: path.join(root, "content", "about", "page.md"),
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

/** The locale file path of the "about" page for a locale. */
function aboutLocaleFile(workspace: EditingWorkspace, locale: string): string {
	return path.join(workspace.localesRoot, "about", `${locale}.po`);
}

/** Given: the locale file of the "about" page records these entries. */
function writeAboutLocaleFile(
	workspace: EditingWorkspace,
	locale: string,
	entries: PoEntry[],
): void {
	const file = aboutLocaleFile(workspace, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, poText(entries), "utf-8");
}

/** Snapshot of every file under a directory tree: relative path -> raw bytes. */
function snapshotTree(root: string): Map<string, Buffer> {
	const files = new Map<string, Buffer>();
	const stack: string[] = [""];
	while (stack.length > 0) {
		const relativeDir = stack.pop() as string;
		for (const entry of fs.readdirSync(path.join(root, relativeDir), { withFileTypes: true })) {
			const relativePath = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
			if (entry.isDirectory()) stack.push(relativePath);
			else files.set(relativePath, fs.readFileSync(path.join(root, relativePath)));
		}
	}
	return files;
}

/** byte-for-byte tree comparison: same files, same UTF-8 bytes, no creation. */
function expectTreeUnchanged(before: Map<string, Buffer>, after: Map<string, Buffer>, msg: string) {
	expect([...after.keys()].sort(), `${msg}: the file set changed`).toEqual(
		[...before.keys()].sort(),
	);
	for (const [relativePath, bytes] of before) {
		const current = after.get(relativePath);
		expect(
			current !== undefined && Buffer.compare(bytes, current) === 0,
			`${msg}: ${relativePath} was modified`,
		).toBe(true);
	}
}

/** The entry the updateTranslation mutation returns (pinned shape). */
type UpdatedEntryDTO = { msgid: string; msgstr: string; locale: string; page: string };

// ---------------------------------------------------------------------------
// GraphQL seam
// ---------------------------------------------------------------------------

/**
 * updateTranslation(path, locale, msgid, msgstr) — the mutation shape the
 * feature resolves; the updated entry comes back with its four fields.
 */
const UPDATE_TRANSLATION_MUTATION = /* GraphQL */ `
	mutation UpdateTranslation(
		$path: String!
		$locale: SiteLocale!
		$msgid: String!
		$msgstr: String!
	) {
		updateTranslation(path: $path, locale: $locale, msgid: $msgid, msgstr: $msgstr) {
			msgid
			msgstr
			locale
			page
		}
	}
`;

/** Introspection discriminator for the token exposure arbitration. */
const MUTATION_FIELDS_QUERY = /* GraphQL */ `
	query MutationFields {
		__type(name: "Mutation") {
			name
			fields {
				name
			}
		}
	}
`;

/** The localized structured read of the "about" page (the slice 1 query). */
const LOCALIZED_CONTENT_QUERY = /* GraphQL */ `
	query LocalizedContent($locale: SiteLocale!) {
		content(path: "about", locale: $locale) {
			sections {
				ComponentName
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
		}
	}
`;

type HeadingElementDTO = { heading: { level: number; text: string } };
type ParagraphElementDTO = { paragraph: string };
type ElementDTO = HeadingElementDTO | ParagraphElementDTO;
type ContentDTO = {
	sections: { ComponentName: string; elements: (ElementDTO | null)[] }[];
};

const server = new ApolloServer({ typeDefs, resolvers });

/** Executes the mutation against one server; the token rides the pinned header. */
async function runMutationOn(
	active: ApolloServer,
	variables: Record<string, unknown>,
	editingToken?: string,
) {
	const headers: Record<string, string> = {};
	if (editingToken !== undefined) headers["x-editing-token"] = editingToken;
	const response = await active.executeOperation(
		{ query: UPDATE_TRANSLATION_MUTATION, variables },
		{ contextValue: { req: { headers } } },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	return response.body.singleResult;
}

const runMutation = (variables: Record<string, unknown>, editingToken?: string) =>
	runMutationOn(server, variables, editingToken);

/** The Mutation field names one server's schema exposes (empty when none). */
async function mutationFieldNamesOf(active: ApolloServer): Promise<string[]> {
	const response = await active.executeOperation(
		{ query: MUTATION_FIELDS_QUERY },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	const data = response.body.singleResult.data as
		{ __type?: { fields?: { name: string }[] } | null } | null | undefined;
	return (data?.__type?.fields ?? []).map((field) => field.name);
}

/** content(path: "about", locale: $locale) — the slice 1 read query. */
async function runContentQuery(locale: string) {
	const response = await server.executeOperation(
		{ query: LOCALIZED_CONTENT_QUERY, variables: { locale } },
		{ contextValue: { req: { headers: {} } } },
	);
	if (response.body.kind !== "single") {
		throw new Error("Expected a single GraphQL result.");
	}
	return response.body.singleResult;
}

type ExecutionResult = Awaited<ReturnType<typeof runMutationOn>>;

function messagesOf(result: ExecutionResult): string[] {
	return (result.errors ?? []).map((error) => error.message);
}

function entryOf(result: ExecutionResult): UpdatedEntryDTO | null {
	const data = result.data as { updateTranslation?: UpdatedEntryDTO | null } | null | undefined;
	return data?.updateTranslation ?? null;
}

function contentOf(result: Awaited<ReturnType<typeof runContentQuery>>): ContentDTO | null {
	const data = result.data as { content?: ContentDTO } | null | undefined;
	return data?.content ?? null;
}

/** Every heading text and paragraph string served in the structured view. */
function servedTexts(content: ContentDTO): string[] {
	const texts: string[] = [];
	for (const section of content.sections) {
		for (const element of section.elements) {
			if (element === null) continue;
			texts.push("heading" in element ? element.heading.text : element.paragraph);
		}
	}
	return texts;
}

/** Sanitization invariant: errors leak neither a path nor the configured token. */
function expectNoLeaks(result: ExecutionResult, msg: string): void {
	for (const message of messagesOf(result)) {
		expect(message, `${msg}: error leaks a filesystem path: ${message}`).not.toMatch(
			ABSOLUTE_PATH_PATTERN,
		);
		expect(message, `${msg}: error leaks the configured editing token`).not.toContain(
			EDITING_TOKEN,
		);
	}
}

beforeAll(async () => {
	await server.start();
});

afterAll(async () => {
	await server.stop();
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
	if (previousEditingTokenEnv === undefined) delete process.env.FIVECMS_EDITING_TOKEN;
	else process.env.FIVECMS_EDITING_TOKEN = previousEditingTokenEnv;
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
	vi.restoreAllMocks();
});

// Fresh temporary roots per scenario: makeEditingWorkspace() is called in each
// test, the CONTENT_PATH spy is dropped by afterEach, the roots by afterAll.
afterEach(() => {
	vi.restoreAllMocks();
});

describe("Rule: The mutation updates the msgstr of a msgid the page already records", () => {
	it("An editor updates a recorded translation and gets the updated entry back", async () => {
		// @smoke scenario.
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);

		// When the translation of "Our Mission" on "about" in "fr" is updated
		// to "Notre cause" through updateTranslation.
		const result = await runMutation(
			{ path: "about", locale: "fr", msgid: MISSION, msgstr: MISSION_FR_EDITED },
			EDITING_TOKEN,
		);
		// Then the mutation succeeds.
		expect(
			result.errors,
			`updateTranslation("about", "fr", "${MISSION}") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		// And the updated entry is returned with its msgid, msgstr, locale, page.
		const entry = entryOf(result);
		expect(entry, "the updated entry must be returned").not.toBeNull();
		expect(entry).toEqual({
			msgid: MISSION,
			msgstr: MISSION_FR_EDITED,
			locale: "fr",
			page: "about",
		});

		// And the write landed: the fr locale file records the new msgstr.
		const entries = PoFile.parse(
			fs.readFileSync(aboutLocaleFile(workspace, "fr"), "utf-8"),
		).entries;
		const missionEntry = entries.find((candidate) => candidate.msgid === MISSION);
		expect(missionEntry?.msgstr, "the fr file must record the updated msgstr").toBe(
			MISSION_FR_EDITED,
		);
	});

	it("An edited translation is served without a redeploy", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);

		// And the content of the page "about" has been queried in the locale "fr".
		const first = await runContentQuery("fr");
		expect(
			first.errors,
			`content("about", "fr") must not fail: ${(first.errors ?? []).map((e) => e.message).join("; ")}`,
		).toBeUndefined();
		expect(
			servedTexts(contentOf(first) as ContentDTO),
			"the Given translation is read first",
		).toContain(MISSION_FR);

		// When the translation of "Our Mission" is updated to "Notre cause".
		const mutation = await runMutation(
			{ path: "about", locale: "fr", msgid: MISSION, msgstr: MISSION_FR_EDITED },
			EDITING_TOKEN,
		);
		expect(
			mutation.errors,
			`updateTranslation("about", "fr", "${MISSION}") must not fail: ${messagesOf(mutation).join("; ")}`,
		).toBeUndefined();

		// And the content of the page "about" is queried in "fr" again.
		const second = await runContentQuery("fr");
		expect(
			second.errors,
			`content("about", "fr") must not fail: ${(second.errors ?? []).map((e) => e.message).join("; ")}`,
		).toBeUndefined();

		// Then the translated text "Notre cause" is served for "Our Mission",
		// without any restart or redeploy of the server under test.
		const texts = servedTexts(contentOf(second) as ContentDTO);
		expect(texts, "the edited translation must be served live").toContain(MISSION_FR_EDITED);
		expect(texts, "the stale translation must not be served").not.toContain(MISSION_FR);
		expect(texts, "the source string must be replaced, not added to").not.toContain(MISSION);
	});

	it("Setting an empty msgstr returns the entry to untranslated", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);

		// When the translation of "Our Mission" is updated to an empty translation.
		const mutation = await runMutation(
			{ path: "about", locale: "fr", msgid: MISSION, msgstr: "" },
			EDITING_TOKEN,
		);
		// Then the mutation succeeds: an empty msgstr is VALID (CEO, 2026-12-11).
		expect(
			mutation.errors,
			`an empty msgstr must be accepted: ${messagesOf(mutation).join("; ")}`,
		).toBeUndefined();

		// And the locale file records the msgid with an empty msgstr.
		const entries = PoFile.parse(
			fs.readFileSync(aboutLocaleFile(workspace, "fr"), "utf-8"),
		).entries;
		const missionEntry = entries.find((candidate) => candidate.msgid === MISSION);
		expect(missionEntry, "the msgid must stay recorded in the fr file").toBeDefined();
		expect(missionEntry?.msgstr, "the recorded msgstr must be empty").toBe("");

		// And the original text "Our Mission" is served for that string.
		const read = await runContentQuery("fr");
		expect(
			read.errors,
			`content("about", "fr") must not fail: ${(read.errors ?? []).map((e) => e.message).join("; ")}`,
		).toBeUndefined();
		const texts = servedTexts(contentOf(read) as ContentDTO);
		expect(texts, "the emptied entry falls back to the source text").toContain(MISSION);
		expect(texts, "the removed translation must not be served").not.toContain(MISSION_FR);
	});
});

describe("Rule: Only msgids recorded by the maintenance pass can be updated", () => {
	it("Updating a msgid the page never recorded", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "en", [{ msgid: MISSION, msgstr: "" }]);
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		// When "Join our team", recorded by no locale file of the page, is updated.
		const result = await runMutation(
			{ path: "about", locale: "fr", msgid: UNRECORDED, msgstr: "Rejoignez notre équipe" },
			EDITING_TOKEN,
		);

		// Then the mutation fails with an error naming "Join our team" as not
		// recorded by the "about" page (no pinned error code family).
		expect(result.errors, `the unrecorded msgid "${UNRECORDED}" must be rejected`).toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must name the rejected msgid: ${message}`).toContain(UNRECORDED);
		expect(message, `the error must state the msgid is not recorded: ${message}`).toMatch(
			/not recorded|never recorded/i,
		);
		expect(message, `the error must name the page: ${message}`).toContain("about");
		expect(entryOf(result), "no entry may be returned for a rejected msgid").toBeNull();
		expectNoLeaks(result, "the unrecorded-msgid error");

		// And the fr locale file is unchanged, byte for byte; no entry created.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "a rejected msgid");
		const entries = PoFile.parse(
			fs.readFileSync(aboutLocaleFile(workspace, "fr"), "utf-8"),
		).entries;
		expect(
			entries.map((entry) => entry.msgid),
			"the rejected msgid must never be created",
		).not.toContain(UNRECORDED);
	});

	it("A msgid recorded in another locale file is not updatable in the target locale", async () => {
		// Lock for COL arbitration 1 (TK-62 plan): the "no locale file of the
		// page records it" clause means the file of the TARGET locale must
		// record the msgid; file drift (en.po holds it, fr.po does not) gets
		// the same "not recorded" error and no creation.
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "en", [{ msgid: MISSION, msgstr: MISSION }]);
		writeAboutLocaleFile(workspace, "fr", [{ msgid: TEAM, msgstr: "" }]);
		const before = snapshotTree(workspace.localesRoot);

		// When "Our Mission" (recorded in en.po only) is updated in the "fr" file.
		const result = await runMutation(
			{ path: "about", locale: "fr", msgid: MISSION, msgstr: MISSION_FR },
			EDITING_TOKEN,
		);

		// Then the mutation fails with the same "not recorded" error family.
		expect(
			result.errors,
			`"${MISSION}" is not recorded by the fr file and must be rejected`,
		).toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must name the rejected msgid: ${message}`).toContain(MISSION);
		expect(message, `the error must state the msgid is not recorded: ${message}`).toMatch(
			/not recorded|never recorded/i,
		);
		expect(message, `the error must name the page: ${message}`).toContain("about");
		expect(entryOf(result), "no entry may be returned for a drifted msgid").toBeNull();
		expectNoLeaks(result, "the file-drift rejection error");

		// And the fr locale file is unchanged, byte for byte, entry not created.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "a file-drift rejection");
		const entries = PoFile.parse(
			fs.readFileSync(aboutLocaleFile(workspace, "fr"), "utf-8"),
		).entries;
		expect(
			entries.map((entry) => entry.msgid),
			"the mutation must never create the msgid in the target locale file",
		).not.toContain(MISSION);
	});
});

describe("Rule: An unknown page or locale fails explicitly, without a partial write", () => {
	it("Updating a translation on a page that does not exist", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		// When the translation on the page "missing-page" is updated.
		const result = await runMutation(
			{ path: "missing-page", locale: "fr", msgid: MISSION, msgstr: MISSION_FR },
			EDITING_TOKEN,
		);

		// Then the mutation fails explicitly, naming the page "missing-page"
		// (the NOT_FOUND family of the feature, not pinned as a code: COL
		// arbitration 2 - only naming + sanitization are asserted).
		expect(result.errors, 'the unknown page "missing-page" must be rejected').toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must name the rejected page: ${message}`).toContain("missing-page");
		expect(entryOf(result), "no entry may be returned for an unknown page").toBeNull();
		expectNoLeaks(result, "the unknown-page error");

		// And no partial write: nothing was created for the unknown page.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "an unknown page");
	});

	it("Updating a translation in a locale the app was not configured with", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		// Given chain precondition: with the editing token configured at
		// startup, the mutation is exposed in the schema. Without this
		// discriminator the request below would die on the missing mutation
		// and graphql-js' own enum coercion would satisfy the "de" assertions
		// vacuously.
		const exposed = await mutationFieldNamesOf(server);
		expect(
			exposed,
			"with an editing token configured, the schema must expose updateTranslation",
		).toContain("updateTranslation");

		// When the translation in the locale "de" (never configured) is updated.
		const result = await runMutation(
			{ path: "about", locale: "de", msgid: MISSION, msgstr: "Unsere Mission" },
			EDITING_TOKEN,
		);

		// Then the mutation fails with an error naming the locale "de" as
		// unsupported.
		expect(result.errors, 'the unconfigured locale "de" must be rejected').toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must name the rejected locale: ${message}`).toContain('"de"');
		expect(message, `the error must state the locale is not supported: ${message}`).toMatch(
			/unsupported|not supported|does not exist/i,
		);
		expect(entryOf(result), "no entry may be returned for a rejected locale").toBeNull();
		expectNoLeaks(result, "the rejected-locale error");

		// And the locale files of the page are unchanged, byte for byte.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "a rejected locale");
	});
});

describe("Rule: The update preserves the integrity of the locale file", () => {
	it("Comments and entry order survive an update", async () => {
		const workspace = makeEditingWorkspace();

		// And the locale files of the "about" page were created by the
		// maintenance pass.
		maintainLocaleFiles({
			contentRoot: workspace.contentRoot,
			localesRoot: workspace.localesRoot,
			locales: CONFIGURED_LOCALES,
		});

		// And the fr file contains the comment "# reviewed by the translator"
		// above the entry for "Our Team".
		const frFile = aboutLocaleFile(workspace, "fr");
		const seeded = fs
			.readFileSync(frFile, "utf-8")
			.replace(`msgid "${TEAM}"`, `${REVIEWER_COMMENT}\nmsgid "${TEAM}"`);
		expect(seeded, "the Given comment must sit above the Our Team entry").not.toBe(
			fs.readFileSync(frFile, "utf-8"),
		);
		fs.writeFileSync(frFile, seeded, "utf-8");

		// When the translation of "Our Team" is updated to "Notre équipe".
		const result = await runMutation(
			{ path: "about", locale: "fr", msgid: TEAM, msgstr: TEAM_FR },
			EDITING_TOKEN,
		);
		expect(
			result.errors,
			`updateTranslation("about", "fr", "${TEAM}") must not fail: ${messagesOf(result).join("; ")}`,
		).toBeUndefined();

		// Then the comment still sits above the updated entry.
		const catalog = PoFile.parse(fs.readFileSync(frFile, "utf-8"));
		const teamEntry = catalog.entries.find((entry) => entry.msgid === TEAM);
		expect(teamEntry, "the updated entry must still be recorded").toBeDefined();
		expect(teamEntry?.comments ?? [], "the entry's PO comment must survive the update").toContain(
			REVIEWER_COMMENT,
		);
		expect(teamEntry?.msgstr, "the entry must carry its updated msgstr").toBe(TEAM_FR);

		// And the msgids appear in the order "Our Mission" then "Our Team".
		expect(
			catalog.entries.map((entry) => entry.msgid),
			"the entry order of the locale file must survive the update",
		).toEqual([MISSION, TEAM]);

		// And the other entries of the fr file are unchanged.
		const missionEntry = catalog.entries.find((entry) => entry.msgid === MISSION);
		expect(
			missionEntry?.msgstr,
			"the untouched entry must keep the empty msgstr the maintenance pass recorded",
		).toBe("");
	});
});

describe("Rule: The mutation is off until an editing token is configured", () => {
	it("No editing token is configured, the mutation is not exposed", async () => {
		// The biconditional that gives this Rule its meaning, measured on the
		// schema shape (COL arbitration 3): configured in the environment at
		// startup => exposed; not configured => absent from the schema, the
		// request rejected as an unknown field/type, never by a runtime guard.

		// Configured half: the server of this suite was built with
		// FIVECMS_EDITING_TOKEN set, so it must expose the mutation.
		const exposed = await mutationFieldNamesOf(server);
		expect(
			exposed,
			"with an editing token configured, the schema must expose updateTranslation",
		).toContain("updateTranslation");

		// Disabled half: a fresh module graph started without the variable.
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		const previousToken = process.env.FIVECMS_EDITING_TOKEN;
		delete process.env.FIVECMS_EDITING_TOKEN;
		vi.resetModules();
		let disabledServer: ApolloServer | null = null;
		try {
			const freshSchemas = await import("../schemas.js");
			const freshResolvers = await import("../resolvers.js");
			const freshGetContents = await import("../../lib/utils/getContents.js");
			// Point the fresh module graph at the temporary fixture too: even a
			// wrongly exposed editing must never write inside src/data.
			vi.spyOn(freshGetContents.getContentsClass, "CONTENT_PATH", "get").mockReturnValue(
				workspace.contentRoot,
			);
			disabledServer = new ApolloServer({
				typeDefs: freshSchemas.typeDefs,
				resolvers: freshResolvers.resolvers,
			});
			await disabledServer.start();

			const disabledFields = await mutationFieldNamesOf(disabledServer);
			expect(
				disabledFields,
				"with no editing token configured, the mutation must not be in the schema",
			).not.toContain("updateTranslation");

			// And the request itself is rejected at the schema level, without a
			// write and without leaking the token the caller presents.
			const result = await runMutationOn(
				disabledServer,
				{ path: "about", locale: "fr", msgid: MISSION, msgstr: MISSION_FR },
				EDITING_TOKEN,
			);
			expect(result.errors, "a mutation against an unconfigured app must fail").toBeDefined();
			expect(entryOf(result), "no entry may be returned by an unconfigured app").toBeNull();
			expectNoLeaks(result, "the unconfigured-app error");
			expectTreeUnchanged(
				before,
				snapshotTree(workspace.localesRoot),
				"an unconfigured app must never write",
			);
		} finally {
			if (disabledServer !== null) await disabledServer.stop();
			if (previousToken === undefined) delete process.env.FIVECMS_EDITING_TOKEN;
			else process.env.FIVECMS_EDITING_TOKEN = previousToken;
		}
	});

	it("A request without an editing token is refused", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		// And the request presents no editing token.
		const result = await runMutation({
			path: "about",
			locale: "fr",
			msgid: MISSION,
			msgstr: MISSION_FR_EDITED,
		});

		// Then the mutation fails with an error stating the editing token is
		// missing, and the error never reveals the configured token.
		expect(result.errors, "a request without the editing token must be refused").toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must mention the editing token: ${message}`).toMatch(/token/i);
		expect(message, `the error must state the token is missing: ${message}`).toMatch(
			/missing|not provided|required|absent|no editing token/i,
		);
		expect(entryOf(result), "no entry may be returned without the token").toBeNull();
		expectNoLeaks(result, "the missing-token error");

		// Refused means not executed: the locale file is untouched.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "a tokenless request");
	});

	it("A request with a wrong editing token is refused", async () => {
		const workspace = makeEditingWorkspace();
		writeAboutLocaleFile(workspace, "fr", [{ msgid: MISSION, msgstr: MISSION_FR }]);
		const before = snapshotTree(workspace.localesRoot);

		// And the request presents a wrong editing token.
		const result = await runMutation(
			{ path: "about", locale: "fr", msgid: MISSION, msgstr: MISSION_FR_EDITED },
			"totally-wrong-token",
		);

		// Then the mutation fails with an error stating the editing token is
		// invalid, and the error never reveals the configured token.
		expect(result.errors, "a request with the wrong editing token must be refused").toBeDefined();
		const message = messagesOf(result).join(" ");
		expect(message, `the error must mention the editing token: ${message}`).toMatch(/token/i);
		expect(message, `the error must state the token is invalid: ${message}`).toMatch(
			/invalid|incorrect|wrong|rejected/i,
		);
		expect(entryOf(result), "no entry may be returned with a wrong token").toBeNull();
		expectNoLeaks(result, "the invalid-token error");

		// Refused means not executed: the locale file is untouched.
		expectTreeUnchanged(before, snapshotTree(workspace.localesRoot), "a wrong-token request");
	});
});
