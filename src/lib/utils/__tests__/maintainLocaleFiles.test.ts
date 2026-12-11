/**
 * RED scenario tests for features/locale-files-maintenance.feature (TK-43).
 *
 * One test block per Gherkin scenario, named after it, grouped by Rule block.
 * The seam is `maintainLocaleFiles` (src/lib/utils/maintainLocaleFiles.ts):
 * "the app starts" is modeled as one call to that entry point against a
 * temporary content root and locales root. "the app is configured with the
 * locales" is modeled as the `locales` input, an implementation choice the
 * feature file explicitly leaves open.
 *
 * Expected state while the feature is unimplemented: all 14 tests fail at the
 * When step because the stub throws "Not implemented". The Given fixtures are
 * real files on disk and a few of them are asserted before the When step to
 * prove the red comes from the missing behavior, not from the fixture setup.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { maintainLocaleFiles } from "../maintainLocaleFiles.js";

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

// Content strings used by the Background content tree (home + about pages).
const HOME_STRINGS = ["Welcome home"];
const ABOUT_STRINGS = ["Our Mission"];

const tempRoots: string[] = [];

/** Creates a throwaway content root + locales root pair for one scenario. */
function makeWorkspace(): Workspace {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-locale-maintenance-"));
	const workspace: Workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

/** Background content: a home page and an "about" page, unless overridden. */
function makeBackgroundContent(workspace: Workspace): void {
	writePage(workspace.contentRoot, "", HOME_STRINGS);
	writePage(workspace.contentRoot, "about", ABOUT_STRINGS);
}

/**
 * Writes `<contentRoot>/<pageDir>/page.md` for `pageDir` ("" is the home
 * page). Each content string is presented as a top-level heading, in the
 * order given: the page reading order.
 */
function writePage(contentRoot: string, pageDir: string, strings: string[]): void {
	const dir = pageDir === "" ? contentRoot : path.join(contentRoot, pageDir);
	fs.mkdirSync(dir, { recursive: true });
	const body = strings.map((text) => `# ${text}\n`).join("\n");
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

/** When the app starts: one call of the maintenance entry point. */
function startTheApp(workspace: Workspace, locales: string[] = CONFIGURED_LOCALES): void {
	maintainLocaleFiles({
		contentRoot: workspace.contentRoot,
		localesRoot: workspace.localesRoot,
		locales,
	});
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

describe("Rule: The configured locales drive generation - one locale file per page per configured locale", () => {
	it('Each configured locale gets its own file for the "about" page', () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);

		startTheApp(workspace);

		// Then the "about" page has a locale file for each of "en", "fr", "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "about", locale))).toBe(true);
		}
		// And no locale file for the "about" page for any other locale
		expect(localeFilesFor(workspace, "about")).toEqual(["cs.po", "en.po", "fr.po"]);
	});

	it("Each configured locale gets its own root file for the home page", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given no root locale file exists
		expect(localeFilesFor(workspace, "")).toEqual([]);

		startTheApp(workspace);

		// Then a root locale file exists for each of "en", "fr", "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "", locale))).toBe(true);
		}
	});

	it("A page added since the previous start gets a file in each configured locale", () => {
		const workspace = makeWorkspace();
		makeBackgroundContent(workspace);

		// Given the locale files of the content were created at a previous start
		const previousFiles: string[] = [];
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			previousFiles.push(
				localeFilePath(workspace, "", locale),
				localeFilePath(workspace, "about", locale),
			);
		}
		// And the content root now also contains a "team" page
		writePage(workspace.contentRoot, "team", ["The Team"]);
		// And no locale file exists for the "team" page
		expect(localeFilesFor(workspace, "team")).toEqual([]);

		const previousSnapshot = snapshotFiles(previousFiles);
		startTheApp(workspace);

		// Then the "team" page has a locale file for each of "en", "fr", "cs"
		for (const locale of CONFIGURED_LOCALES) {
			expect(fs.existsSync(localeFilePath(workspace, "team", locale))).toBe(true);
		}
		// And the locale files of the other pages are unchanged
		expectFilesUnchanged(previousSnapshot);
	});
});

describe("Rule: A newly created locale file is pre-filled with the page's English source strings", () => {
	it("A created file records every source string of its page as a msgid", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the "about" page presents "Our Mission" and "Our Team"
		writePage(workspace.contentRoot, "about", ["Our Mission", "Our Team"]);
		// And no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);

		startTheApp(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			// Then each created file records both source strings as msgids
			const entries = parsePoEntries(localeFilePath(workspace, "about", locale));
			const msgids = entries.map((entry) => entry.msgid);
			expect(msgids).toContain("Our Mission");
			expect(msgids).toContain("Our Team");
			// And every msgstr in the locale files of the "about" page is empty
			expect(entries.filter((entry) => entry.msgstr !== "")).toEqual([]);
		}
	});

	it("A non-source locale file is pre-filled with the English source, not with a translation", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the "about" page presents the content string "Our Mission"
		writePage(workspace.contentRoot, "about", ["Our Mission"]);
		// And no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);

		startTheApp(workspace);

		// Then the "fr" file records the English msgid with an empty msgstr
		const entries = parsePoEntries(localeFilePath(workspace, "about", "fr"));
		expect(entries).toContainEqual({ msgid: "Our Mission", msgstr: "" });
	});
});

describe("Rule: A content string is recorded in the locale file of its own page", () => {
	it("A string added to a page is recorded in that page's locale files", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "about", ["Our Mission", "Join our team"]);
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the locale files of the "about" page already exist
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "about", locale, [{ msgid: "Our Mission", msgstr: "" }]);
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
		}
		// And no locale file of the "about" page contains "Join our team"
		for (const locale of CONFIGURED_LOCALES) {
			expect(
				parsePoEntries(localeFilePath(workspace, "about", locale)).some(
					(entry) => entry.msgid === "Join our team",
				),
			).toBe(false);
		}

		startTheApp(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			// Then each "about" file contains the new msgid with an empty msgstr
			expect(parsePoEntries(localeFilePath(workspace, "about", locale))).toContainEqual({
				msgid: "Join our team",
				msgstr: "",
			});
			// And no locale file of another page contains it
			expect(fs.readFileSync(localeFilePath(workspace, "", locale), "utf-8")).not.toContain(
				'msgid "Join our team"',
			);
		}
	});

	it("A string added to the home page is recorded in the root locale files", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", [...HOME_STRINGS, "Get started"]);
		writePage(workspace.contentRoot, "about", ABOUT_STRINGS);

		// Given the root locale files already exist, without "Get started"
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
		}

		startTheApp(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			// Then each root file contains the new msgid
			const msgids = parsePoEntries(localeFilePath(workspace, "", locale)).map(
				(entry) => entry.msgid,
			);
			expect(msgids).toContain("Get started");
			// And no locale file of any other page contains it
			expect(fs.readFileSync(localeFilePath(workspace, "about", locale), "utf-8")).not.toContain(
				"Get started",
			);
		}
	});
});

describe("Rule: Recorded strings follow the reading order of the page", () => {
	it("A string inserted in the middle of a page is recorded in place", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the locale files of the "about" page already exist
		const teamMsgstr: Record<string, string> = {
			en: "The Team",
			fr: "Notre équipe",
			cs: "Náš tým",
		};
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "about", locale, [
				{ msgid: "Our Team", msgstr: teamMsgstr[locale] },
			]);
		}
		// And the "about" page presents, in reading order, "Our Mission" then "Our Team"
		writePage(workspace.contentRoot, "about", ["Our Mission", "Our Team"]);

		startTheApp(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			// Then the msgids follow the page reading order
			const entries = parsePoEntries(localeFilePath(workspace, "about", locale));
			expect(entries.map((entry) => entry.msgid)).toEqual(["Our Mission", "Our Team"]);
			// And the entry for "Our Team" keeps its recorded msgstr
			expect(entries.find((entry) => entry.msgid === "Our Team")?.msgstr).toBe(teamMsgstr[locale]);
		}
	});
});

describe("Rule: Recording again never duplicates a string nor alters an entry", () => {
	it("A string already recorded stays recorded exactly once", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the locale files of the "about" page already exist and already
		// record "Join our team", which the page presents
		writePage(workspace.contentRoot, "about", ["Our Mission", "Join our team"]);
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "about", locale, [
				{ msgid: "Our Mission", msgstr: "" },
				{ msgid: "Join our team", msgstr: "" },
			]);
		}

		const aboutFiles = CONFIGURED_LOCALES.map((locale) =>
			localeFilePath(workspace, "about", locale),
		);
		const snapshot = snapshotFiles(aboutFiles);
		startTheApp(workspace);

		for (const file of aboutFiles) {
			// Then the entry for "Join our team" appears exactly once
			const occurrences = parsePoEntries(file).filter(
				(entry) => entry.msgid === "Join our team",
			).length;
			expect(occurrences).toBe(1);
		}
		// And the locale files of the "about" page are otherwise unchanged
		expectFilesUnchanged(snapshot);
	});

	it("Translations entered by hand survive a start while their string is on the page", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the "fr" file of the "about" page records "Notre mission" for
		// "Our Mission", and the page still presents that string
		writePage(workspace.contentRoot, "about", ["Our Mission"]);
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "about", locale, [
				{ msgid: "Our Mission", msgstr: locale === "fr" ? "Notre mission" : "" },
			]);
		}

		startTheApp(workspace);

		// Then the "fr" file still records the hand-typed translation
		expect(parsePoEntries(localeFilePath(workspace, "about", "fr"))).toContainEqual({
			msgid: "Our Mission",
			msgstr: "Notre mission",
		});
	});

	it("Starting without any content change leaves every locale file untouched", () => {
		const workspace = makeWorkspace();

		// Given every content string is already recorded in the locale file of
		// its page for each configured locale
		makeBackgroundContent(workspace);
		const allFiles: string[] = [];
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			allFiles.push(
				localeFilePath(workspace, "", locale),
				localeFilePath(workspace, "about", locale),
			);
		}

		const snapshot = snapshotFiles(allFiles);
		startTheApp(workspace);

		// Then every locale file is unchanged, byte for byte
		expectFilesUnchanged(snapshot);
	});
});

describe("Rule: A string removed from a page loses its whole entry from every locale file of that page", () => {
	it("A string removed from the page loses its entry, hand-typed translation included", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", HOME_STRINGS);

		// Given the locale files of the "about" page already record "Our Mission"
		// (with the hand-typed "Notre mission" in "fr") and a second string
		const removedMsgstr: Record<string, string> = {
			en: "",
			fr: "Notre mission",
			cs: "Naše mise",
		};
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "about", locale, [
				{ msgid: "Our Mission", msgstr: removedMsgstr[locale] },
				{ msgid: "Our Team", msgstr: "" },
			]);
		}
		// And the "about" page no longer presents "Our Mission"
		writePage(workspace.contentRoot, "about", ["Our Team"]);

		startTheApp(workspace);

		for (const locale of CONFIGURED_LOCALES) {
			const file = localeFilePath(workspace, "about", locale);
			const entries = parsePoEntries(file);
			// Then no "about" locale file has an entry for the removed string
			expect(entries.some((entry) => entry.msgid === "Our Mission")).toBe(false);
			// And the hand-typed translation appears nowhere in the page's files
			expect(fs.readFileSync(file, "utf-8")).not.toContain("Notre mission");
			// And the other entries are unchanged
			expect(entries).toContainEqual({ msgid: "Our Team", msgstr: "" });
		}
	});
});

describe("Rule: A removed page loses its locale files; a removed locale keeps its files", () => {
	it("A page removed from the content loses all of its locale files", () => {
		const workspace = makeWorkspace();

		// Given the locale files of the content were created at a previous start
		writePage(workspace.contentRoot, "", HOME_STRINGS);
		const rootFiles: string[] = [];
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			rootFiles.push(localeFilePath(workspace, "", locale));
		}
		// And the "about" page is no longer part of the content
		fs.rmSync(path.join(workspace.contentRoot, "about"), { recursive: true, force: true });

		const rootSnapshot = snapshotFiles(rootFiles);
		startTheApp(workspace);

		// Then no locale file exists for the "about" page
		expect(localeFilesFor(workspace, "about")).toEqual([]);
		// And the root locale files are unchanged
		expectFilesUnchanged(rootSnapshot);
	});

	it("A locale removed from the configuration keeps its existing locale files", () => {
		const workspace = makeWorkspace();

		// Given the locale files of the content were created at a previous start
		// for "en", "fr" and "cs"
		makeBackgroundContent(workspace);
		const csFiles: string[] = [];
		for (const locale of CONFIGURED_LOCALES) {
			writeLocaleFile(workspace, "", locale, [{ msgid: HOME_STRINGS[0], msgstr: "" }]);
			writeLocaleFile(workspace, "about", locale, [{ msgid: ABOUT_STRINGS[0], msgstr: "" }]);
			if (locale === "cs") {
				csFiles.push(
					localeFilePath(workspace, "", locale),
					localeFilePath(workspace, "about", locale),
				);
			}
		}

		// And the configured locales change from "en", "fr", "cs" to "en", "fr"
		const csSnapshot = snapshotFiles(csFiles);
		startTheApp(workspace, ["en", "fr"]);

		// Then every "cs" locale file is unchanged, byte for byte
		expectFilesUnchanged(csSnapshot);
		// And the still-configured locales keep their files
		for (const locale of ["en", "fr"]) {
			expect(fs.existsSync(localeFilePath(workspace, "about", locale))).toBe(true);
			expect(fs.existsSync(localeFilePath(workspace, "", locale))).toBe(true);
		}
	});
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});
