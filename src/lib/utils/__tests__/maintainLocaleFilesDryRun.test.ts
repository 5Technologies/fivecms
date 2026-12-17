/**
 * TK-97 ops prerequisites: the `dryRun` seam of the maintenance pass
 * (src/lib/utils/maintainLocaleFiles.ts). No new .feature contract is opened
 * by this ticket - the dry-run requirement comes from the frozen chain
 * contract "roundtable-synthesis" §5 and is designed in the TK-97 doc
 * "danny-data-root-dry-run".
 *
 * Three obligations, one file each concern:
 * (i) a dry run never writes: the WHOLE locales tree hashes byte-identical
 *     before and after (files, directories, mtimes-in-content are irrelevant,
 *     bytes and layout are not), and the report carries the expected counters;
 * (ii) the flat msgid computation migrates nothing today: `migrated 0 across
 *     0 file(s)` is pinned - phase 2 flips that number in this same pass;
 * (iii) dry-run vs real-run parity on one fixture: the msgid sets the dry run
 *     predicts (kept + added, minus dropped) are exactly what the real run
 *     writes, and writes happen only in the real run.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { maintainLocaleFiles } from "../maintainLocaleFiles.js";
import type { LocaleMaintenanceReport } from "../maintainLocaleFiles.js";

type Workspace = {
	contentRoot: string;
	localesRoot: string;
};

type PoEntry = {
	msgid: string;
	msgstr: string;
};

// Same Background shape as the maintenance suites: "en" and "fr" configured.
const CONFIGURED_LOCALES = ["en", "fr"];

const tempRoots: string[] = [];

/** Creates a throwaway content root + locales root pair. */
function makeWorkspace(): Workspace {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-dry-run-"));
	const workspace: Workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

/** Writes `<contentRoot>/<pageDir>/page.md`, one heading per content string. */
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

function localeFilePath(workspace: Workspace, pageDir: string, locale: string): string {
	return pageDir === ""
		? path.join(workspace.localesRoot, `${locale}.po`)
		: path.join(workspace.localesRoot, pageDir, `${locale}.po`);
}

function poText(entries: PoEntry[]): string {
	const blocks = [
		'msgid ""\nmsgstr ""\n',
		...entries.map((entry) => `msgid "${entry.msgid}"\nmsgstr "${entry.msgstr}"\n`),
	];
	return blocks.join("\n");
}

function writeLocaleFile(workspace: Workspace, pageDir: string, locale: string, raw: string): void {
	const file = localeFilePath(workspace, pageDir, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, raw, "utf-8");
}

/** Minimal parser for the simple single-line PO fixtures (independent codec). */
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
	return entries.filter((entry) => entry.msgid !== "");
}

/**
 * sha256 over the WHOLE tree of `root`: directory layout (every directory,
 * including empty ones, and missing roots included) plus every file's
 * relative path and raw bytes. Any write, mkdir or delete changes it.
 */
function treeHash(root: string): string {
	const hash = createHash("sha256");
	if (!fs.existsSync(root)) return hash.update("MISSING").digest("hex");
	const walk = (dir: string): void => {
		const entries = fs
			.readdirSync(dir, { withFileTypes: true })
			.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			const absolute = path.join(dir, entry.name);
			const relative = path.relative(root, absolute);
			if (entry.isDirectory()) {
				hash.update(`D ${relative}\n`);
				walk(absolute);
			} else if (entry.isFile()) {
				const bytes = createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
				hash.update(`F ${relative} ${bytes}\n`);
			} else {
				hash.update(`OTHER ${relative}\n`);
			}
		}
	};
	hash.update(`ROOT ${path.basename(root)}\n`);
	walk(root);
	return hash.digest("hex");
}

function runPass(workspace: Workspace, dryRun: boolean): LocaleMaintenanceReport {
	return maintainLocaleFiles({
		contentRoot: workspace.contentRoot,
		localesRoot: workspace.localesRoot,
		locales: CONFIGURED_LOCALES,
		dryRun,
	});
}

function reportFile(report: LocaleMaintenanceReport, file: string) {
	const found = report.files.find((entry) => entry.file === file);
	if (found === undefined) throw new Error(`missing report entry for ${file}`);
	return found;
}

/**
 * Shared fixture: home ("Welcome home") and about ("Our Mission", "Our
 * Vision") in the content; a "team" page with NO locale files yet (creation
 * path); fr/about.po holds a hand-typed translation plus the §3.9 orphan
 * "Our History" (update path); everything else already matches (no-op path).
 */
function makeFixture(): Workspace {
	const workspace = makeWorkspace();
	writePage(workspace.contentRoot, "", ["Welcome home"]);
	writePage(workspace.contentRoot, "about", ["Our Mission", "Our Vision"]);
	writePage(workspace.contentRoot, "team", ["The Team"]);

	writeLocaleFile(workspace, "", "en", poText([{ msgid: "Welcome home", msgstr: "" }]));
	writeLocaleFile(workspace, "", "fr", poText([{ msgid: "Welcome home", msgstr: "Bienvenue" }]));
	writeLocaleFile(
		workspace,
		"about",
		"en",
		poText([
			{ msgid: "Our Mission", msgstr: "" },
			{ msgid: "Our Vision", msgstr: "" },
		]),
	);
	writeLocaleFile(
		workspace,
		"about",
		"fr",
		[
			'msgid ""',
			'msgstr ""',
			"",
			"# hand-typed, must survive",
			'msgid "Our Mission"',
			'msgstr "Notre mission"',
			"",
			'msgid "Our History"',
			'msgstr "Notre histoire"',
			"",
		].join("\n"),
	);
	return workspace;
}

describe("Dry run: the pass computes everything and writes NOTHING", () => {
	it("the whole locales tree is byte-identical before and after the dry run", () => {
		const workspace = makeFixture();
		const localesBefore = treeHash(workspace.localesRoot);
		const contentBefore = treeHash(workspace.contentRoot);

		const report = runPass(workspace, true);

		expect(treeHash(workspace.localesRoot)).toBe(localesBefore);
		expect(treeHash(workspace.contentRoot)).toBe(contentBefore);
		// The creation path predicted no file: none appeared.
		expect(fs.existsSync(path.join(workspace.localesRoot, "team"))).toBe(false);
		expect(fs.existsSync(localeFilePath(workspace, "team", "fr"))).toBe(false);
		// The prune path removed nothing: the orphan file is still on disk.
		expect(fs.existsSync(localeFilePath(workspace, "about", "fr"))).toBe(true);
		expect(report.dryRun).toBe(true);
	});

	it("the report carries the per-file outcomes and the final counters", () => {
		const workspace = makeFixture();
		const report = runPass(workspace, true);

		expect(report.files).toHaveLength(6);

		// Creation path: predicted, not performed.
		const teamFr = reportFile(report, localeFilePath(workspace, "team", "fr"));
		expect(teamFr.status).toBe("created");
		expect(teamFr.added).toEqual(["The Team"]);
		expect(teamFr.dropped).toEqual([]);
		expect(teamFr.kept).toEqual([]);

		// Update path: hand-typed entry kept, §3.9 orphan dropped, new string added.
		const aboutFr = reportFile(report, localeFilePath(workspace, "about", "fr"));
		expect(aboutFr.status).toBe("updated");
		expect(aboutFr.kept).toEqual(["Our Mission"]);
		expect(aboutFr.dropped).toEqual(["Our History"]);
		expect(aboutFr.added).toEqual(["Our Vision"]);

		// No-op path: reported unchanged, entries listed as kept.
		const aboutEn = reportFile(report, localeFilePath(workspace, "about", "en"));
		expect(aboutEn.status).toBe("unchanged");
		expect(aboutEn.kept).toEqual(["Our Mission", "Our Vision"]);

		// (ii) pinned current behavior: the flat msgid computation migrates nothing
		// today - phase 2 fills this same seam without changing the CLI.
		expect(report.migratedCount).toBe(0);
		expect(report.migratedFileCount).toBe(0);
		for (const file of report.files) expect(file.migrated).toEqual([]);
		expect(report.droppedCount).toBe(1);
	});

	it("a removed page's locale files are reported as deleted, never removed", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", ["Welcome home"]);
		writeLocaleFile(
			workspace,
			"events",
			"fr",
			poText([{ msgid: "Upcoming events", msgstr: "À venir" }]),
		);

		const localesBefore = treeHash(workspace.localesRoot);
		const report = runPass(workspace, true);

		expect(treeHash(workspace.localesRoot)).toBe(localesBefore);
		const deleted = reportFile(report, localeFilePath(workspace, "events", "fr"));
		expect(deleted.status).toBe("deleted");
		expect(deleted.dropped).toEqual(["Upcoming events"]);
		expect(report.droppedCount).toBe(1);
		expect(fs.existsSync(localeFilePath(workspace, "events", "fr"))).toBe(true);
	});
});

describe("Dry run vs real run: same decisions, writes only in the real run", () => {
	it("the predicted msgid sets match the real run's files byte-for-byte on the same fixture", () => {
		const dry = makeFixture();
		const real = makeFixture();

		const dryReport = runPass(dry, true);
		const realReport = runPass(real, false);

		// The real run reports the very same per-file decisions as the dry run.
		expect(
			realReport.files.map((f) => [
				f.file.replace(real.localesRoot, ""),
				f.status,
				f.added,
				f.dropped,
				f.kept,
			]),
		).toEqual(
			dryReport.files.map((f) => [
				f.file.replace(dry.localesRoot, ""),
				f.status,
				f.added,
				f.dropped,
				f.kept,
			]),
		);

		// Parity: kept + added msgids of each prediction are exactly the msgids
		// the real run leaves in the file; dropped msgids are gone.
		for (const prediction of dryReport.files) {
			const relative = path.relative(dry.localesRoot, prediction.file);
			const realFile = path.join(real.localesRoot, relative);
			const msgids = new Set(parsePoEntries(realFile).map((entry) => entry.msgid));
			const predicted = [...prediction.kept, ...prediction.added];
			expect([...msgids].sort(), `msgid set of ${relative}`).toEqual([...predicted].sort());
			for (const droppedMsgid of prediction.dropped) expect(msgids.has(droppedMsgid)).toBe(false);
		}

		// The hand-typed msgstr and comment of a KEPT entry survive the real run.
		const realAboutFr = fs.readFileSync(localeFilePath(real, "about", "fr"), "utf-8");
		expect(realAboutFr).toContain('msgid "Our Mission"\nmsgstr "Notre mission"');
		expect(realAboutFr).toContain("# hand-typed, must survive");
		expect(realAboutFr).not.toContain("Our History");

		// Writes happened only in the real run: the dry fixture is untouched.
		expect(treeHash(dry.localesRoot)).not.toBe(treeHash(real.localesRoot));
		expect(fs.existsSync(path.join(dry.localesRoot, "team"))).toBe(false);
		expect(fs.existsSync(path.join(real.localesRoot, "team"))).toBe(true);
	});
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});
