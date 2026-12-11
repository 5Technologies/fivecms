/**
 * RED scenario tests for features/locale-maintenance-wiring.feature (TK-48,
 * round 4: running the locale files maintenance at app start).
 *
 * One test per Gherkin scenario, named after it, grouped under one describe
 * per Rule. No Cucumber runner: the .feature file is the living documentation.
 *
 * Seam, by Rule - Rules 1 and 5 are about the app START, Rules 2-4 about the
 * maintenance pass itself:
 * - Rules 2, 3 and 4 run `maintainLocaleFiles` (src/lib/utils/
 *   maintainLocaleFiles.ts), the capability seam already used by the
 *   locale-files-maintenance suite; "When the app starts" is modeled as the
 *   maintenance pass running over the temporary content and locales roots.
 * - Rules 1 and 5 run `runStartupLocaleMaintenance` (src/lib/utils/
 *   startupLocaleMaintenance.ts), the startup pass entry point that
 *   src/index.ts will have to call. It is a deliberate stub that throws, so
 *   the four startup tests are red because the startup wiring is ABSENT.
 *   "the app starts and serves the content" is modeled as the startup pass
 *   completing without crashing (the flow then proceeds to serve); actually
 *   serving content belongs to the dev-server integration seam, not this one.
 *
 * Expected state against the current implementation (tip b0f204d), 7 red:
 * - the 4 startup tests: the app never runs any maintenance pass at start
 *   (the stub throws "Not implemented");
 * - "Each item of a list is recorded as its own entry": extraction is
 *   whole-block, a list collapses into one concatenated msgid;
 * - "A comment above a kept entry survives a rewrite": PoFile drops every
 *   comment on rewrite;
 * - "A kept sub-page keeps its locale files when its parent page is gone":
 *   pruning a removed page deletes its directory recursively, taking the
 *   locale files of kept sub-pages down with it.
 * 2 tests are GREEN because the behavior is already conforming, kept
 * unweakened as guard rails for the Rule 4 fix:
 * - "A removed page takes the locale files of its sub-pages with it" (the
 *   recursive directory prune already covers this direction);
 * - "A removed sub-page loses only its own locale files" (kept parents are
 *   skipped before their sub-directories are pruned).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { maintainLocaleFiles } from "../maintainLocaleFiles.js";
import { runStartupLocaleMaintenance } from "../startupLocaleMaintenance.js";

type Workspace = {
	contentRoot: string;
	localesRoot: string;
};

type PoEntry = {
	msgid: string;
	msgstr: string;
};

// Background: "the app is configured with the locales \"en\", \"fr\" and \"cs\"".
const CONFIGURED_LOCALES = ["en", "fr", "cs"];

// Background content: a home page and an "about" page.
const HOME_STRINGS = ["Welcome home"];
const ABOUT_STRINGS = ["Our Mission"];

const tempRoots: string[] = [];

/** Creates a throwaway content root + locales root pair for one scenario. */
function makeWorkspace(): Workspace {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-locale-wiring-"));
	const workspace: Workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

/** Background content: a home page and an "about" page. */
function makeBackgroundContent(workspace: Workspace): void {
	writePage(workspace.contentRoot, "", headingBody(HOME_STRINGS));
	writePage(workspace.contentRoot, "about", headingBody(ABOUT_STRINGS));
}

/** Each content string presented as a top-level heading, in reading order. */
function headingBody(strings: string[]): string {
	return strings.map((text) => `# ${text}\n`).join("\n");
}

/**
 * Writes `<contentRoot>/<pageDir>/page.md` for `pageDir` ("" is the home
 * page) with the given raw Markdown body (frontmatter included by this helper).
 */
function writePage(contentRoot: string, pageDir: string, body: string): void {
	const dir = pageDir === "" ? contentRoot : path.join(contentRoot, pageDir);
	fs.mkdirSync(dir, { recursive: true });
	const title = pageDir === "" ? "Home" : pageDir;
	fs.writeFileSync(
		path.join(dir, "page.md"),
		`---\ntitle: ${title}\ndescription: The ${title} page.\n---\n\n${body}`,
		"utf-8",
	);
}

/** Resolves the locale file path of a page ("" is the home page, root files). */
function localeFilePath(workspace: Workspace, pageDir: string, locale: string): string {
	return pageDir === ""
		? path.join(workspace.localesRoot, `${locale}.po`)
		: path.join(workspace.localesRoot, pageDir, `${locale}.po`);
}

/** Serializes PO entries with a standard empty header, like the repo's .po files. */
function poText(entries: PoEntry[]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map((entry) => `msgid "${entry.msgid}"\nmsgstr "${entry.msgstr}"\n`),
	];
	return blocks.join("\n");
}

function writeLocaleFile(
	workspace: Workspace,
	pageDir: string,
	locale: string,
	entries: PoEntry[],
): void {
	const file = localeFilePath(workspace, pageDir, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, poText(entries), "utf-8");
}

/** Writes raw locale file content (comments included) for a page + locale. */
function writeLocaleRaw(workspace: Workspace, pageDir: string, locale: string, raw: string): void {
	const file = localeFilePath(workspace, pageDir, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, raw, "utf-8");
}

/** Minimal parser for the simple single-line PO fixtures and expected files. */
function parsePoEntries(file: string): PoEntry[] {
	const entries: PoEntry[] = [];
	let pendingMsgid: string | null = null;
	for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
		const msgid = /^msgid "(.*)"$/.exec(line);
		if (msgid !== null) {
			pendingMsgid = msgid[1];
			continue;
		}
		const msgstr = /^msgstr "(.*)"$/.exec(line);
		if (msgstr !== null && pendingMsgid !== null) {
			entries.push({ msgid: pendingMsgid, msgstr: msgstr[1] });
			pendingMsgid = null;
		}
	}
	// Drop the PO header entry (msgid ""), it is not a content string.
	return entries.filter((entry) => entry.msgid !== "");
}

/** Every `.po` file present for a page; [] when it has no locale file at all. */
function localeFilesFor(workspace: Workspace, pageDir: string): string[] {
	const dir = pageDir === "" ? workspace.localesRoot : path.join(workspace.localesRoot, pageDir);
	if (!fs.existsSync(dir)) return [];
	return fs
		.readdirSync(dir)
		.filter((name) => name.endsWith(".po"))
		.sort();
}

/** The locale file paths of a page for every configured locale. */
function localeFilesOf(workspace: Workspace, pageDir: string): string[] {
	return CONFIGURED_LOCALES.map((locale) => localeFilePath(workspace, pageDir, locale));
}

/**
 * Rules 2-4 seam: the maintenance pass itself, "the app starts" modeled as
 * the pass running (same modeling as the locale-files-maintenance suite).
 */
function runAppMaintenancePass(workspace: Workspace): void {
	maintainLocaleFiles({
		contentRoot: workspace.contentRoot,
		localesRoot: workspace.localesRoot,
		locales: CONFIGURED_LOCALES,
	});
}

/**
 * Rules 1 and 5 seam: the app starts by running the startup maintenance pass
 * entry point that src/index.ts will have to call, reporting into `log`.
 */
function startTheApp(
	workspace: Workspace,
	log: string[],
	locales: string[] = CONFIGURED_LOCALES,
): void {
	runStartupLocaleMaintenance({
		contentRoot: workspace.contentRoot,
		localesRoot: workspace.localesRoot,
		locales,
		logStartup: (message) => log.push(message),
	});
}

/** Rule 5 assertion: the startup log reports the locale files could not be maintained. */
function expectMaintenanceFailureReported(log: string[]): void {
	const reports = log.filter((line) => /locale files/i.test(line) && /maintain/i.test(line));
	expect(reports.length).toBeGreaterThan(0);
}

/** Snapshots file contents (before the When step) for byte-for-byte checks. */
function snapshotFiles(files: string[]): Map<string, string> {
	const snapshot = new Map<string, string>();
	for (const file of files) snapshot.set(file, fs.readFileSync(file, "utf-8"));
	return snapshot;
}

function expectFilesUnchanged(snapshot: Map<string, string>): void {
	for (const [file, content] of snapshot) {
		expect(fs.readFileSync(file, "utf-8")).toBe(content);
	}
}

describe("Rule: The app performs a maintenance pass at every start", () => {
	it("Starting with no locale file yet maintains the whole content", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given no locale file exists for the "about" page, and no root locale file exists
		expect(localeFilesFor(workspace, "about")).toEqual([]);
		expect(localeFilesFor(workspace, "")).toEqual([]);

		// When the app starts
		startTheApp(workspace, []);

		// Then the "about" page has a locale file for each of the locales "en", "fr" and "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "about", locale))).toBe(true);
		}
		// And a root locale file exists for each of the locales "en", "fr" and "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "", locale))).toBe(true);
		}
	});

	it("Content changed since the previous start is picked up at the next start", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given the locale files of the content were created at a previous start
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
		}
		// And the content root now also contains a "team" page
		writePage(workspace.contentRoot, "team", headingBody(["The Team"]));
		// And no locale file exists for the "team" page
		expect(localeFilesFor(workspace, "team")).toEqual([]);

		const previousSnapshot = snapshotFiles([
			...localeFilesOf(workspace, ""),
			...localeFilesOf(workspace, "about"),
		]);

		// When the app starts
		startTheApp(workspace, []);

		// Then the "team" page has a locale file for each of the locales "en", "fr" and "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "team", locale))).toBe(true);
		}
		// And the locale files of the other pages are unchanged
		expectFilesUnchanged(previousSnapshot);
	});
});

describe("Rule: A source string is one presented block, and a list item is a string of its own", () => {
	it("Each item of a list is recorded as its own entry", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", headingBody(HOME_STRINGS));

		// Given the "about" page presents the list with the items "Fast setup" then "Friendly support"
		writePage(workspace.contentRoot, "about", "- Fast setup\n- Friendly support\n");
		// And no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);

		// When the app starts
		runAppMaintenancePass(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			const msgids = parsePoEntries(localeFilePath(workspace, "about", locale)).map(
				(entry) => entry.msgid,
			);
			// Then the locale file records the msgid "Fast setup"
			expect(msgids).toContain("Fast setup");
			// And the locale file records the msgid "Friendly support"
			expect(msgids).toContain("Friendly support");
			// And no msgid contains both "Fast setup" and "Friendly support"
			expect(
				msgids.some((msgid) => msgid.includes("Fast setup") && msgid.includes("Friendly support")),
			).toBe(false);
		}
	});
});

describe("Rule: Rewriting a locale file preserves its comments", () => {
	it("A comment above a kept entry survives a rewrite", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", headingBody(HOME_STRINGS));

		// Given the "about" page presents the content strings "Our Mission" and "Our History"
		writePage(workspace.contentRoot, "about", headingBody(["Our Mission", "Our History"]));
		// Given the "fr" file of the "about" page holds a general note and the scenario
		// comment above the entry for "Our Mission", and records only "Our Mission"
		const frFile = localeFilePath(workspace, "about", "fr");
		writeLocaleRaw(
			workspace,
			"about",
			"fr",
			[
				'msgid ""',
				'msgstr ""',
				"",
				"# Hand-written general note: this file is maintained, keep the comments.",
				"# English-first: leave empty until final wording",
				'msgid "Our Mission"',
				'msgstr ""',
				"",
			].join("\n"),
		);
		// And the "fr" file does not record "Our History"
		expect(parsePoEntries(frFile).map((entry) => entry.msgid)).toEqual(["Our Mission"]);

		// When the app starts
		runAppMaintenancePass(workspace);

		// Then the "fr" file records the msgid "Our History"
		expect(parsePoEntries(frFile)).toContainEqual({ msgid: "Our History", msgstr: "" });
		const content = fs.readFileSync(frFile, "utf-8");
		// And the comment still appears above the entry for "Our Mission"
		expect(content).toMatch(
			/# English-first: leave empty until final wording\nmsgid "Our Mission"/,
		);
		// And the other comments of the file are kept
		expect(content).toContain("# Hand-written general note");
	});
});

describe("Rule: The pass deletes exactly the locale files of the pages that are gone", () => {
	it("A removed page takes the locale files of its sub-pages with it", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given the locale files of the content were created at a previous start,
		// which also contained the "events" page and its "events/past" sub-page
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "events", locale, [{ msgid: "Upcoming events", msgstr: "" }]);
			writeLocaleFile(workspace, "events/past", locale, [{ msgid: "Past events", msgstr: "" }]);
		}
		// And neither the "events" page nor the "events/past" sub-page is part of the
		// content anymore: the content tree holds only home and "about"
		expect(fs.existsSync(path.join(workspace.contentRoot, "events"))).toBe(false);

		const keptSnapshot = snapshotFiles([
			...localeFilesOf(workspace, ""),
			...localeFilesOf(workspace, "about"),
		]);

		// When the app starts
		runAppMaintenancePass(workspace);

		// Then no locale file exists for the "events" page
		expect(localeFilesFor(workspace, "events")).toEqual([]);
		// And no locale file exists for the "events/past" sub-page
		expect(localeFilesFor(workspace, "events/past")).toEqual([]);
		// And the locale files of the other pages are unchanged
		expectFilesUnchanged(keptSnapshot);
	});

	it("A removed sub-page loses only its own locale files", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given the locale files of the content were created at a previous start,
		// which also contained the "about/team" sub-page
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about/team", locale, [{ msgid: "The Team", msgstr: "" }]);
		}
		// And the "about/team" sub-page is no longer part of the content while the
		// "about" page is: the content tree holds home, "about", but no "about/team"
		expect(fs.existsSync(path.join(workspace.contentRoot, "about", "team"))).toBe(false);

		const keptSnapshot = snapshotFiles([
			...localeFilesOf(workspace, ""),
			...localeFilesOf(workspace, "about"),
		]);

		// When the app starts
		runAppMaintenancePass(workspace);

		// Then no locale file exists for the "about/team" sub-page
		expect(localeFilesFor(workspace, "about/team")).toEqual([]);
		// And the locale files of the "about" page are unchanged
		expectFilesUnchanged(keptSnapshot);
	});

	it("A kept sub-page keeps its locale files when its parent page is gone", () => {
		const workspace = makeWorkspace();

		// Given the content still holds the "about/team" sub-page (no "about" page):
		// the "about" page is no longer part of the content, the sub-page is
		writePage(workspace.contentRoot, "", headingBody(HOME_STRINGS));
		writePage(workspace.contentRoot, "about/team", headingBody(["The Team"]));
		// And the locale files of the content were created at a previous start,
		// when both the "about" page and its "about/team" sub-page existed
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about/team", locale, [{ msgid: "The Team", msgstr: "" }]);
		}

		const teamSnapshot = snapshotFiles(localeFilesOf(workspace, "about/team"));

		// When the app starts
		runAppMaintenancePass(workspace);

		// Then the locale files of the "about/team" sub-page are unchanged, byte for byte
		expectFilesUnchanged(teamSnapshot);
		// And no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);
	});
});

describe("Rule: A failed maintenance pass never keeps the app from starting", () => {
	it("The locales root is unusable", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given the app's locales root is missing
		fs.rmSync(workspace.localesRoot, { recursive: true, force: true });
		expect(fs.existsSync(workspace.localesRoot)).toBe(false);

		const startupLog: string[] = [];

		// When the app starts, Then the app starts and serves the content (never crashes)
		expect(() => {
			startTheApp(workspace, startupLog);
		}).not.toThrow();
		// And the app reports in its startup log that the locale files could not be maintained
		expectMaintenanceFailureReported(startupLog);
	});

	it("A configured locale cannot be used as a locale file name", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		const startupLog: string[] = [];

		// When the app starts, the configured locales having changed from "en", "fr"
		// and "cs" to "en", "fr" and "fr fr". Then the app starts and serves the
		// content (never crashes)
		expect(() => {
			startTheApp(workspace, startupLog, ["en", "fr", "fr fr"]);
		}).not.toThrow();
		// And the app reports in its startup log that the locale files could not be maintained
		expectMaintenanceFailureReported(startupLog);
	});
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});
