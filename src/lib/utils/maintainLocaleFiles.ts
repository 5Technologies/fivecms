/**
 * Entry point for the locale files maintenance story
 * (features/locale-files-maintenance.feature).
 *
 * The capability seam chosen for TK-43: one maintenance pass over the locale
 * tree. The app runs it at every start through `runStartupLocaleMaintenance`
 * (src/lib/utils/startupLocaleMaintenance.ts), wired into src/index.ts
 * (round 4, features/locale-maintenance-wiring.feature).
 *
 * Behavior implemented for TK-44 (the seven Rules of the maintenance feature)
 * and refined in round 4 (TK-49, one decision per TK-45 reserve):
 * - the configured locales drive generation: one `.po` file per page per
 *   configured locale, mirroring the content tree (home page -> root files);
 * - created files are pre-filled with the page's English source strings as
 *   msgids and empty msgstr, in all locales;
 * - a source string is one presented block of a page, and a list contributes
 *   one string per list item; the component section markers (`--"Name` /
 *   `"--`, see parseMarkdown.ts) are structure, not presented content, so
 *   they are never msgids (the hand-written `.po` files in src/data/locales
 *   are the convention);
 * - a string lives in the locale files of its own page, msgids following the
 *   page reading order;
 * - recording is idempotent: a file whose entries already match the page is
 *   left untouched byte for byte; on a rewrite, hand-typed msgstr and the
 *   `#` comments of the kept entries survive;
 * - a string removed from a page loses its whole entry from that page's
 *   files; a page removed from the content loses exactly its own locale
 *   files, a removed page also loses the files of its removed sub-pages,
 *   while a sub-page still in the content keeps its files even when its
 *   parent page is gone;
 * - a locale withdrawn from the configuration keeps its files untouched.
 */
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { List, RootContent } from "mdast";
import { PoEntry, PoFile } from "./poFile.js";
import { LocaleMaintenanceError, LocaleMaintenanceErrorCode } from "./localeMaintenanceError.js";
import { blockMsgid, type BlockMsgid } from "./mdastMsgid.js";
import { RESERVED_TOKEN_RE, stripTokens } from "./inlineMarkers.js";
import { isComponentMarker } from "./componentMarkers.js";

export type LocaleMaintenanceInput = {
	/** Root of the content tree: directories containing `page.md` files. */
	contentRoot: string;
	/**
	 * Root of the locale tree, mirroring the content tree:
	 * home page -> `<localesRoot>/<locale>.po`, `about` page ->
	 * `<localesRoot>/about/<locale>.po` (see the feature file vocabulary).
	 */
	localesRoot: string;
	/**
	 * Locales configured for the app. This set drives generation: one locale
	 * file per page per configured locale. HOW the app is configured is an
	 * implementation choice deliberately not specified by the feature.
	 */
	locales: string[];
	/**
	 * Dry run (TK-97 ops prerequisite, chain contract "roundtable-synthesis"
	 * §5): the pass runs the SAME decision logic and returns the full report
	 * of what it would do, but never writes, creates or deletes a single byte
	 * (no mkdir, no rename, no remove). This option is THE seam the phase-2
	 * msgid migration will branch into - the maintenance logic is never forked
	 * (DRY); see the design doc "danny-data-root-dry-run" on TK-97.
	 */
	dryRun?: boolean;
};

/** How the pass left (in a dry run: would leave) one locale file. */
export type LocaleFileReportStatus = "created" | "unchanged" | "updated" | "deleted";

/**
 * One msgid migration the emphasis-markers chain performs (phase 2, contract
 * §3.8): the legacy flat msgid rewritten into the derived markers msgid,
 * msgstr copied along (never consumed) and the machine-countable comment
 * appended on the derived entry only. Populated whenever the extraction
 * records a markers msgid deriving from an existing translated flat entry.
 */
export type MsgidMigrationReport = {
	/** The legacy flat msgid currently on disk. */
	from: string;
	/** The derived markers msgid it would become (§3.3 `kind: markers`). */
	to: string;
	/** The msgstr copied onto the derived entry, hand-typed translations included. */
	msgstr: string;
};

export type RawAsteriskWarning = {
	msgid: string;
	reason: "raw-asterisk-emphasis";
};

/** What the pass did - or WOULD have done, in a dry run - to one locale file. */
export type LocaleFileReport = {
	file: string;
	pageKey: string;
	locale: string;
	status: LocaleFileReportStatus;
	/** msgids the pass introduces (new page strings; the whole file when created). */
	added: string[];
	/** Entries removed with their whole msgid: page-removed strings (Rule 6) and §3.9 orphans. */
	dropped: string[];
	/** Entries the pass keeps (msgids present both before and after). */
	kept: string[];
	/** Phase-2 seam: flat -> markers msgid migrations, see {@link MsgidMigrationReport}. */
	migrated: MsgidMigrationReport[];
	warnings: RawAsteriskWarning[];
};

/** The report of one maintenance pass: per-file outcomes plus final counters. */
export type LocaleMaintenanceReport = {
	dryRun: boolean;
	files: LocaleFileReport[];
	/** Total msgid migrations, §3.8 emphasis markers included (0 without any). */
	migratedCount: number;
	/** Files carrying at least one migration. */
	migratedFileCount: number;
	/** Entries dropped with their whole msgid, §3.9 orphan asymmetry included. */
	droppedCount: number;
	rawAsteriskWarningCount: number;
};

/**
 * Feature flag the ops CLI (`scripts/maintain-locales-dry-run.mjs`) checks
 * before trusting a build with `dryRun`: an older module silently ignores
 * unknown options, and a "dry run" that writes would be the monkey's paw.
 */
export const LOCALE_MAINTENANCE_DRY_RUN_SUPPORTED = true;
export const LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED = true;

const RAW_ASTERISK_WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

export function hasRawAsteriskEmphasis(msgstr: string): boolean {
	const characters = Array.from(msgstr);
	let openerSeen = false;
	let cursor = 0;

	while (cursor < characters.length) {
		if (characters[cursor] !== "*") {
			cursor += 1;
			continue;
		}

		const start = cursor;
		while (cursor < characters.length && characters[cursor] === "*") cursor += 1;
		const previousIsWord = start > 0 && RAW_ASTERISK_WORD_CHAR_RE.test(characters[start - 1]);
		const nextIsWord =
			cursor < characters.length && RAW_ASTERISK_WORD_CHAR_RE.test(characters[cursor]);

		if (openerSeen) {
			if (previousIsWord && !nextIsWord) return true;
		} else if (!previousIsWord && nextIsWord) {
			openerSeen = true;
		}
	}

	return false;
}

export function formatRawAsteriskWarningLine(file: string, msgid: string): string {
	return `warning: "${msgid}" in ${file} uses raw asterisks instead of {em}…{/em} / {strong}…{/strong} tokens`;
}

/** The file every content page directory is named after. */
const PAGE_FILE = "page.md";

/** Page key of the home page: the content root itself, no directory segment. */
const HOME_PAGE_KEY = "";

/** A locale name doubles as a file name: only safe characters are allowed. */
const LOCALE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Shared remark parser instance: Markdown bodies are read-only inputs. */
const markdownProcessor = unified().use(remarkParse);

/**
 * A crawled content page: its tree-relative directory key ("" for the home
 * page) and its source strings in reading order, duplicates folded into the
 * first occurrence.
 */
type Page = {
	pageKey: string;
	msgids: BlockMsgid[];
};

/**
 * One maintenance pass over the locale tree: discover the pages of the
 * content tree, bring every page x configured locale file in step with its
 * page, then delete the locale files of pages no longer part of the content.
 *
 * @param input - The {@link LocaleMaintenanceInput} seam contract, plus the
 *        optional `dryRun` flag (zero writes, full report - see the type).
 *
 * @returns {LocaleMaintenanceReport} What the pass did to each locale file,
 *          with the final counters (same report shape in both modes).
 *
 * @throws {LocaleMaintenanceError} when a root is unusable, a configured
 *         locale name cannot be used as a file name, or a page's locale file
 *         cannot be read or written.
 */
export function maintainLocaleFiles(input: LocaleMaintenanceInput): LocaleMaintenanceReport {
	const { contentRoot, localesRoot, locales, dryRun = false } = input;

	assertDirectoryUsable(contentRoot, LocaleMaintenanceErrorCode.CONTENT_ROOT_UNUSABLE);
	assertDirectoryUsable(localesRoot, LocaleMaintenanceErrorCode.LOCALES_ROOT_UNUSABLE);

	for (const locale of locales) {
		if (!LOCALE_NAME_PATTERN.test(locale)) {
			throw new LocaleMaintenanceError(
				`Invalid locale: "${locale}" cannot be used as a locale file name.`,
				LocaleMaintenanceErrorCode.INVALID_LOCALE,
			);
		}
	}

	const files: LocaleFileReport[] = [];
	const pages = crawlPages(contentRoot);
	for (const page of pages) {
		for (const locale of locales) {
			syncLocaleFile(localesRoot, page.pageKey, locale, page.msgids, dryRun, files);
		}
	}
	pruneRemovedPages(localesRoot, pages, dryRun, files);

	const migratedCount = files.reduce((total, file) => total + file.migrated.length, 0);
	const migratedFileCount = files.filter((file) => file.migrated.length > 0).length;
	const droppedCount = files.reduce((total, file) => total + file.dropped.length, 0);
	const rawAsteriskWarningCount = files.reduce((total, file) => total + file.warnings.length, 0);
	return { dryRun, files, migratedCount, migratedFileCount, droppedCount, rawAsteriskWarningCount };
}

/** Throws `code` unless `dir` exists and is a directory. */
function assertDirectoryUsable(dir: string, code: LocaleMaintenanceErrorCode): void {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(dir);
	} catch {
		throw new LocaleMaintenanceError(`The ${dir} directory is missing.`, code);
	}
	if (!stat.isDirectory()) {
		throw new LocaleMaintenanceError(`The ${dir} path is not a directory.`, code);
	}
}

/**
 * Crawls the content tree for pages: every directory containing a `page.md`,
 * keyed by its tree-relative path ("" is the home page). Each page's source
 * strings are extracted in reading order (top to bottom of the Markdown body,
 * YAML frontmatter excluded - it is metadata, not presented content).
 */
function crawlPages(contentRoot: string): Page[] {
	const pages: Page[] = [];

	for (const relativeFile of listTreeEntries(contentRoot)) {
		if (relativeFile !== PAGE_FILE && !relativeFile.endsWith(`/${PAGE_FILE}`)) continue;

		const pageKey =
			relativeFile === PAGE_FILE ? HOME_PAGE_KEY : relativeFile.slice(0, -PAGE_FILE.length - 1);

		let rawMarkdown: string;
		try {
			rawMarkdown = fs.readFileSync(path.join(contentRoot, relativeFile), "utf-8");
		} catch {
			throw new LocaleMaintenanceError(
				`Unable to read the content of page "${pageKey}".`,
				LocaleMaintenanceErrorCode.PAGE_LOCALE_IO_FAILED,
			);
		}
		pages.push({ pageKey, msgids: extractSourceStrings(rawMarkdown) });
	}

	return pages;
}

/**
 * Extracts the page's source msgids, in reading order, from raw Markdown:
 * a source string is one presented block (heading, paragraph, ...), and a
 * list contributes one string per list item. Component section markers,
 * empty blocks and msgids repeated on the page contribute nothing new: a
 * repeated msgid is recorded once, at its first position. Every msgid comes
 * from `blockMsgid` with its kind tag (§3.3): one computation site, the
 * migration gate carried as data.
 */
function extractSourceStrings(rawMarkdown: string): BlockMsgid[] {
	// gray-matter strips the YAML frontmatter: it configures the page, it is
	// not content presented on it, so it is never a msgid.
	const body = matter(rawMarkdown).content;
	const tree = markdownProcessor.parse(body);

	const msgids: BlockMsgid[] = [];
	const seen = new Set<string>();
	for (const block of tree.children) {
		for (const extracted of blockStrings(block)) {
			if (seen.has(extracted.msgid)) continue;
			seen.add(extracted.msgid);
			msgids.push(extracted);
		}
	}
	return msgids;
}

/**
 * The msgids one top-level block contributes: nothing for a component
 * section marker, one msgid per list item for a list, and one msgid for
 * any other presented block (empty blocks contribute nothing).
 */
function blockStrings(block: RootContent): BlockMsgid[] {
	if (isComponentMarker(block)) return [];
	if (block.type === "list") return listStrings(block);
	const extracted = blockMsgid(block);
	return extracted.msgid === "" ? [] : [extracted];
}

/** One msgid per list item of a list, in document order, nested lists inlined. */
function listStrings(list: List): BlockMsgid[] {
	const msgids: BlockMsgid[] = [];
	for (const item of list.children) {
		for (const child of item.children) {
			if (child.type === "list") {
				msgids.push(...listStrings(child));
				continue;
			}
			const extracted = blockMsgid(child);
			if (extracted.msgid !== "") msgids.push(extracted);
		}
	}
	return msgids;
}

/**
 * Brings one locale file of one page in step with its page:
 * - missing file -> created, pre-filled with the page's msgids and empty msgstr;
 * - existing file whose entries already match the page (order, msgids and
 *   msgstr) -> left untouched, byte for byte (idempotence, Rule 5);
 * - otherwise -> rewritten in page reading order, entries that survive keeping
 *   their recorded msgstr (hand-typed translations included) and their `#`
 *   comments, page strings that were missing inserted with an empty msgstr,
 *   page-removed strings dropped with their whole entry (Rules 4 and 6, and
 *   the round 4 Rule "rewriting a locale file preserves its comments").
 *
 * Phase-2 emphasis migration (§3.8), on the SAME decision path (never forked):
 * when the extraction records a `markers` msgid with no exact entry and the
 * file holds a legacy flat entry equal to `stripTokens(markers msgid)`, that
 * legacy entry is COPIED (never consumed) onto the marker msgid — msgstr and
 * comments preserved, plus the machine-countable {@link MIGRATION_COMMENT}
 * exactly once on the derived entry. Collisions keep both keys: the exact
 * flat hit wins on its own bytes, the marker twin receives the copy. The
 * whole migration is gated on the `kind` tag, never on msgid bytes (§3.3).
 * Every migration is reported in `report.migrated`, in dry runs included —
 * the ops dry-run contract of TK-97, with no CLI change.
 *
 * §5: a rewritten file is delivered by write-temp-then-rename, never by
 * truncating the live file in place.
 */
function syncLocaleFile(
	localesRoot: string,
	pageKey: string,
	locale: string,
	msgids: BlockMsgid[],
	dryRun: boolean,
	files: LocaleFileReport[],
): void {
	const file = localeFilePath(localesRoot, pageKey, locale);
	const report: LocaleFileReport = {
		file,
		pageKey,
		locale,
		status: "unchanged",
		added: [],
		dropped: [],
		kept: [],
		migrated: [],
		warnings: [],
	};
	files.push(report);

	const desired: PoEntry[] = msgids.map((extracted) => ({ msgid: extracted.msgid, msgstr: "" }));

	try {
		if (!fs.existsSync(file)) {
			report.status = "created";
			report.added = msgids.map((extracted) => extracted.msgid);
			if (dryRun) return;
			fs.mkdirSync(path.dirname(file), { recursive: true });
			writeLocaleFileAtomically(file, PoFile.serialize({ headerComments: [], entries: desired }));
			return;
		}

		const current = PoFile.parse(fs.readFileSync(file, "utf-8"));
		if (sameEntries(current.entries, desired)) {
			report.kept = current.entries.map((entry) => entry.msgid);
			return;
		}

		report.status = "updated";
		const updated = rebuildEntries(current.entries, msgids, report);

		if (dryRun) return;
		writeLocaleFileAtomically(file, PoFile.serialize({ ...current, entries: updated }));
	} catch (error) {
		if (error instanceof LocaleMaintenanceError) throw error;
		throw new LocaleMaintenanceError(
			`Unable to update the "${locale}" locale file of page "${pageKey}".`,
			LocaleMaintenanceErrorCode.PAGE_LOCALE_IO_FAILED,
		);
	}
}

/** The exact machine-countable migration comment (§3.8). */
const MIGRATION_COMMENT = "# msgid updated automatically: emphasis markers added";

/**
 * Rewrites the recorded entries in page reading order, filling the report
 * lists (kept, dropped, added, migrated) and returning the exact entries the
 * rewrite WOULD put on file — dry runs run this too, they only skip the
 * write.
 */
function rebuildEntries(
	current: PoEntry[],
	msgids: BlockMsgid[],
	report: LocaleFileReport,
): PoEntry[] {
	const recorded = new Map(current.map((entry) => [entry.msgid, entry]));
	const desiredMsgids = new Set(msgids.map((extracted) => extracted.msgid));
	report.kept = current
		.filter((entry) => desiredMsgids.has(entry.msgid))
		.map((entry) => entry.msgid);
	report.dropped = current
		.filter((entry) => !desiredMsgids.has(entry.msgid))
		.map((entry) => entry.msgid);
	report.added = msgids.map((extracted) => extracted.msgid).filter((msgid) => !recorded.has(msgid));

	const updated: PoEntry[] = [];
	for (const extracted of msgids) {
		const kept = recorded.get(extracted.msgid);
		if (kept !== undefined) {
			updated.push({
				msgid: extracted.msgid,
				msgstr: kept.msgstr,
				comments: kept.comments ?? [],
			});
			collectRawAsteriskWarning(extracted, kept.msgstr, report);
			continue;
		}
		const migrated = migrateLegacyEntry(extracted, recorded);
		if (migrated !== null) {
			report.migrated.push({
				from: migrated.from,
				to: extracted.msgid,
				msgstr: migrated.entry.msgstr,
			});
			updated.push(migrated.entry);
			collectRawAsteriskWarning(extracted, migrated.entry.msgstr, report);
			continue;
		}
		updated.push({ msgid: extracted.msgid, msgstr: "", comments: [] });
	}
	return updated;
}

function collectRawAsteriskWarning(
	extracted: BlockMsgid,
	msgstr: string,
	report: LocaleFileReport,
): void {
	if (extracted.kind !== "markers" || stripTokens(extracted.msgid) === extracted.msgid) return;
	if (msgstr === "" || RESERVED_TOKEN_RE.test(msgstr)) return;
	if (!hasRawAsteriskEmphasis(msgstr)) return;
	report.warnings.push({ msgid: extracted.msgid, reason: "raw-asterisk-emphasis" });
}

/**
 * The §3.8 migration, gated on the `kind` tag: only a `markers` msgid that
 * actually carries tokens derives from a legacy flat entry, and only a legacy
 * entry WITH a translation has something to carry (an empty msgstr would
 * only add comment noise). The legacy entry is copied, never consumed: exact
 * hits keep their own entries untouched.
 */
function migrateLegacyEntry(
	extracted: BlockMsgid,
	recorded: Map<string, PoEntry>,
): { from: string; entry: PoEntry } | null {
	if (extracted.kind !== "markers") return null;
	const legacyMsgid = stripTokens(extracted.msgid);
	if (legacyMsgid === extracted.msgid) return null;
	const legacy = recorded.get(legacyMsgid);
	if (legacy === undefined || legacy.msgstr === "") return null;
	return {
		from: legacyMsgid,
		entry: {
			msgid: extracted.msgid,
			msgstr: legacy.msgstr,
			comments: [...(legacy.comments ?? []), MIGRATION_COMMENT],
		},
	};
}

/**
 * §5 atomicity: the content lands on a sibling temp file first, then a
 * rename delivers it in one step. A crash mid-write can never leave the
 * CEO's locale file truncated; the temp file is cleaned up when the
 * write or the rename itself fails.
 */
function writeLocaleFileAtomically(file: string, content: string): void {
	const temp = path.join(path.dirname(file), `.${path.basename(file)}.tmp`);
	try {
		fs.writeFileSync(temp, content, "utf-8");
		fs.renameSync(temp, file);
	} catch (error) {
		try {
			fs.rmSync(temp, { force: true });
		} catch {
			// Best effort: a leftover temp file is never a locale file.
		}
		throw error;
	}
}

/**
 * Deletes exactly the locale files of pages no longer part of the content
 * (Rule 7, with the round 4 prune scope settled from the TK-45 reserves):
 * the root files when the home page is gone; otherwise, per page directory,
 * only the `.po` files of pages absent from the content, deepest directories
 * first so a removed page also loses the files of its removed sub-pages,
 * while a sub-page still in the content keeps its files byte for byte even
 * when its parent page is gone. Emptied page directories are dropped. Files
 * of pages still in the content are never touched here - in particular, a
 * locale withdrawn from the configuration keeps its files.
 */
function pruneRemovedPages(
	localesRoot: string,
	pages: Page[],
	dryRun: boolean,
	files: LocaleFileReport[],
): void {
	const keptPageKeys = new Set(pages.map((page) => page.pageKey));

	if (!keptPageKeys.has(HOME_PAGE_KEY)) {
		for (const entry of listTreeEntries(localesRoot)) {
			if (entry.includes("/")) continue;
			removeLocaleFile(path.join(localesRoot, entry), HOME_PAGE_KEY, dryRun, files);
		}
	}

	// Deepest first: each removed page directory only loses its own locale
	// files, never the directories of its kept sub-pages, and an emptied
	// directory is cleaned before its parent is examined.
	for (const dir of listTreeDirectories(localesRoot).sort(
		(a, b) => b.split("/").length - a.split("/").length,
	)) {
		const absolute = path.join(localesRoot, dir);
		if (!fs.existsSync(absolute)) continue;
		if (keptPageKeys.has(dir)) continue;
		for (const name of fs.readdirSync(absolute)) {
			removeLocaleFile(path.join(absolute, name), dir, dryRun, files);
		}
		if (!dryRun && fs.readdirSync(absolute).length === 0) {
			fs.rmSync(absolute, { recursive: true });
		}
	}
}

/**
 * Reports and removes a single `*.po` file of a pruned page; anything else is
 * left alone. In a dry run the file is only reported, never removed: its
 * entries count as dropped (Rule 7 - a page gone from the content loses its
 * whole files, translations included).
 */
function removeLocaleFile(
	absoluteFile: string,
	pageKey: string,
	dryRun: boolean,
	files: LocaleFileReport[],
): void {
	if (!absoluteFile.endsWith(".po")) return;

	const locale = path.basename(absoluteFile, ".po");
	let dropped: string[] = [];
	if (dryRun) {
		try {
			dropped = PoFile.parse(fs.readFileSync(absoluteFile, "utf-8")).entries.map(
				(entry) => entry.msgid,
			);
		} catch {
			// Unreadable file: nothing to report, the removal itself was never fatal.
		}
	}
	files.push({
		file: absoluteFile,
		pageKey,
		locale,
		status: "deleted",
		added: [],
		dropped,
		kept: [],
		migrated: [],
		warnings: [],
	});

	if (!dryRun) fs.rmSync(absoluteFile, { force: true });
}

/**
 * The maintenance-locale-tree page key of a content path relative to the
 * content root: "about/page.md" -> "about", "page.md" -> "" (home page).
 * Exported for the read side: the translated read serves exactly the page
 * keys this maintenance layout defines (features/content-translations.feature).
 */
export function pageKeyOf(relativePath: string): string {
	const normalized = relativePath.split(path.sep).join("/");
	return normalized === PAGE_FILE ? HOME_PAGE_KEY : path.posix.dirname(normalized);
}

/**
 * The path of the `locale` file of the page keyed by `pageKey` ("" -> root).
 * Exported for reuse: the translated read serves exactly the files this
 * maintenance pass maintains (features/content-translations.feature).
 */
export function localeFilePath(localesRoot: string, pageKey: string, locale: string): string {
	return pageKey === HOME_PAGE_KEY
		? path.join(localesRoot, `${locale}.po`)
		: path.join(localesRoot, pageKey, `${locale}.po`);
}

/** True when both entry lists match pairwise (order, msgid and msgstr). */
function sameEntries(a: readonly PoEntry[], b: readonly PoEntry[]): boolean {
	return (
		a.length === b.length &&
		a.every((entry, index) => entry.msgid === b[index].msgid && entry.msgstr === b[index].msgstr)
	);
}

/**
 * Recursively lists every file and directory under `root`, as `/`-separated
 * paths relative to `root` (the content and locales trees are both mirrored
 * on this shape).
 */
function listTreeEntries(root: string): string[] {
	const entries: string[] = [];
	for (const entry of fs.readdirSync(root, { recursive: true })) {
		if (typeof entry !== "string") continue;
		entries.push(entry.split(path.sep).join("/"));
	}
	return entries;
}

/** The directories under `root`, as `/`-separated paths relative to `root`. */
function listTreeDirectories(root: string): string[] {
	return listTreeEntries(root).filter((entry) => {
		try {
			return fs.statSync(path.join(root, entry)).isDirectory();
		} catch {
			return false;
		}
	});
}
