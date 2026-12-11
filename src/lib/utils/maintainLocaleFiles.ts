/**
 * Entry point for the locale files maintenance story
 * (features/locale-files-maintenance.feature).
 *
 * Test seam chosen for TK-43: the app calls `maintainLocaleFiles` once at
 * startup so the locale files under `localesRoot` never drift from the
 * content tree. `src/index.ts` does NOT call it yet - wiring it into the app
 * start is product work and deliberately out of scope here.
 *
 * Behavior implemented for TK-44 (the seven Rules of the feature file):
 * - the configured locales drive generation: one `.po` file per page per
 *   configured locale, mirroring the content tree (home page -> root files);
 * - created files are pre-filled with the page's English source strings as
 *   msgids and empty msgstr, in all locales;
 * - a string lives in the locale files of its own page, msgids following the
 *   page reading order;
 * - recording is idempotent: a file whose entries already match the page is
 *   left untouched byte for byte, hand-typed msgstr survive;
 * - a string removed from a page loses its whole entry from that page's
 *   files; a page removed from the content loses its locale files;
 * - a locale withdrawn from the configuration keeps its files untouched.
 */
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { RootContent } from "mdast";
import { PoEntry, PoFile } from "./poFile.js";
import { LocaleMaintenanceError, LocaleMaintenanceErrorCode } from "./localeMaintenanceError.js";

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
};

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
	strings: string[];
};

/**
 * One maintenance pass over the locale tree: discover the pages of the
 * content tree, bring every page x configured locale file in step with its
 * page, then delete the locale files of pages no longer part of the content.
 *
 * @param input - The {@link LocaleMaintenanceInput} seam contract (unchanged).
 *
 * @throws {LocaleMaintenanceError} when a root is unusable, a configured
 *         locale name cannot be used as a file name, or a page's locale file
 *         cannot be read or written.
 */
export function maintainLocaleFiles(input: LocaleMaintenanceInput): void {
	const { contentRoot, localesRoot, locales } = input;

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

	const pages = crawlPages(contentRoot);
	for (const page of pages) {
		for (const locale of locales) {
			syncLocaleFile(localesRoot, page.pageKey, locale, page.strings);
		}
	}
	pruneRemovedPages(localesRoot, pages);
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
		pages.push({ pageKey, strings: extractSourceStrings(rawMarkdown) });
	}

	return pages;
}

/**
 * Extracts the page's source strings, in reading order, from raw Markdown:
 * each block-level Markdown node (heading, paragraph, list item, ...) yields
 * its text; empty blocks are skipped and a string repeated on the page is
 * recorded once, at its first position.
 */
function extractSourceStrings(rawMarkdown: string): string[] {
	// gray-matter strips the YAML frontmatter: it configures the page, it is
	// not content presented on it, so it is never a msgid.
	const body = matter(rawMarkdown).content;
	const tree = markdownProcessor.parse(body);

	const strings: string[] = [];
	const seen = new Set<string>();
	for (const block of tree.children) {
		const text = nodeText(block).trim();
		if (text === "" || seen.has(text)) continue;
		seen.add(text);
		strings.push(text);
	}
	return strings;
}

/** Concatenates the text of a Markdown AST node, in document order. */
function nodeText(node: RootContent): string {
	if ("value" in node) return node.value;
	if ("children" in node) return node.children.map((child) => nodeText(child)).join("");
	return "";
}

/**
 * Brings one locale file of one page in step with its page:
 * - missing file -> created, pre-filled with the page's msgids and empty msgstr;
 * - existing file whose entries already match the page (order, msgids and
 *   msgstr) -> left untouched, byte for byte (idempotence, Rule 5);
 * - otherwise -> rewritten in page reading order, entries that survive keeping
 *   their recorded msgstr (hand-typed translations included), page strings
 *   that were missing inserted with an empty msgstr, page-removed strings
 *   dropped with their whole entry (Rules 4 and 6).
 */
function syncLocaleFile(
	localesRoot: string,
	pageKey: string,
	locale: string,
	strings: string[],
): void {
	const file = localeFilePath(localesRoot, pageKey, locale);
	const desired: PoEntry[] = strings.map((msgid) => ({ msgid, msgstr: "" }));

	try {
		if (!fs.existsSync(file)) {
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.writeFileSync(file, PoFile.serialize(desired), "utf-8");
			return;
		}

		const current = PoFile.parse(fs.readFileSync(file, "utf-8"));
		if (sameEntries(current, desired)) return;

		const recordedMsgstr = new Map(current.map((entry) => [entry.msgid, entry.msgstr]));
		const updated: PoEntry[] = desired.map((entry) => ({
			msgid: entry.msgid,
			msgstr: recordedMsgstr.get(entry.msgid) ?? "",
		}));
		fs.writeFileSync(file, PoFile.serialize(updated), "utf-8");
	} catch (error) {
		if (error instanceof LocaleMaintenanceError) throw error;
		throw new LocaleMaintenanceError(
			`Unable to update the "${locale}" locale file of page "${pageKey}".`,
			LocaleMaintenanceErrorCode.PAGE_LOCALE_IO_FAILED,
		);
	}
}

/**
 * Deletes the locale files of pages no longer part of the content (Rule 7):
 * the root files when the home page is gone, whole mirrored page directories
 * otherwise (locale files of every locale they hold, the content they belong
 * to is gone). Files of pages still in the content are never touched here -
 * in particular, a locale withdrawn from the configuration keeps its files.
 */
function pruneRemovedPages(localesRoot: string, pages: Page[]): void {
	const keptPageKeys = new Set(pages.map((page) => page.pageKey));

	if (!keptPageKeys.has(HOME_PAGE_KEY)) {
		for (const entry of listTreeEntries(localesRoot)) {
			if (entry.includes("/")) continue;
			removeLocaleFile(path.join(localesRoot, entry));
		}
	}

	// Shallowest first: a removed branch is deleted whole, its descendants
	// are then gone and skipped by the existence check below.
	for (const dir of listTreeDirectories(localesRoot).sort(
		(a, b) => a.split("/").length - b.split("/").length,
	)) {
		const absolute = path.join(localesRoot, dir);
		if (!fs.existsSync(absolute)) continue;
		if (keptPageKeys.has(dir)) continue;
		fs.rmSync(absolute, { recursive: true, force: true });
	}
}

/** Removes a single `*.po` file from the locales tree; anything else is left alone. */
function removeLocaleFile(absoluteFile: string): void {
	if (!absoluteFile.endsWith(".po")) return;
	fs.rmSync(absoluteFile, { force: true });
}

/** The path of the `locale` file of the page keyed by `pageKey` ("" -> root). */
function localeFilePath(localesRoot: string, pageKey: string, locale: string): string {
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
