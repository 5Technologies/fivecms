/**
 * Translated reads for the content query (features/content-translations.feature,
 * slice 1).
 *
 * Source of truth: the `.po` locale files maintained by
 * `maintainLocaleFiles` (features/locale-files-maintenance.feature), laid out
 * `<localesRoot>/<pageKey>/<locale>.po` with the locales root derived from the
 * content root exactly as src/index.ts does. Both sides reuse the same
 * `PoFile` codec and the same `localeFilePath` layout (DRY: zero msgid drift).
 *
 * Contract (from the feature and the TK-52/TK-53 arbitrations):
 * - only the structured view is translated: sections (rawSection + elements,
 *   headings, paragraphs and list items, each item on its own msgid);
 *   `rawMarkdown` stays the verbatim disk bytes;
 * - an empty msgstr or a msgid absent from the file falls back to the source
 *   text: never an empty string, never an error, a missing file included;
 * - the catalog is memoized per locale file and revalidated against the file
 *   stat on every read, so a disk edit is served without a redeploy and the
 *   cache can never mix locales or serve stale entries.
 */
import fs from "node:fs";
import path from "node:path";
import { getContentsClass, type Content } from "./getContents.js";
import { localeFilePath } from "./maintainLocaleFiles.js";
import type {
	FiveElement,
	FiveListItem,
	FiveMarkdown,
	FiveMarkdowns,
	FiveSection,
} from "./parseMarkdown.js";
import { PoFile } from "./poFile.js";

/** msgid -> non-empty msgstr for one page x locale. */
export type TranslationCatalog = Map<string, string>;

/** An empty catalog: the source text is served everywhere. */
const EMPTY_CATALOG: TranslationCatalog = new Map();

/** Memoized catalog per locale file, revalidated against the file stat. */
const catalogCache = new Map<string, { statKey: string; catalog: TranslationCatalog }>();

/** The locales root, derived from the content root exactly as src/index.ts. */
export function localesRoot(): string {
	return path.resolve(getContentsClass.CONTENT_PATH, "..", "locales");
}

/**
 * The maintenance-locale-tree page key of a content path relative to the
 * content root: "about/page.md" -> "about", "page.md" -> "" (home page).
 */
export function pageKeyOf(relativePath: string): string {
	const normalized = relativePath.split(path.sep).join("/");
	return normalized === "page.md" ? "" : path.posix.dirname(normalized);
}

/**
 * The translation catalog of one page x locale, read from disk through the
 * stat-validated memoization. A missing or unreadable file is simply an empty
 * catalog: the feature makes no locale file a precondition of a successful read.
 */
export function loadCatalog(pageKey: string, locale: string): TranslationCatalog {
	const file = localeFilePath(localesRoot(), pageKey, locale);

	let stat: fs.Stats;
	try {
		stat = fs.statSync(file);
	} catch {
		return EMPTY_CATALOG;
	}
	if (!stat.isFile()) return EMPTY_CATALOG;

	const statKey = `${stat.mtimeMs}:${stat.size}`;
	const cached = catalogCache.get(file);
	if (cached !== undefined && cached.statKey === statKey) return cached.catalog;

	let catalog: TranslationCatalog;
	try {
		catalog = catalogOf(PoFile.parse(fs.readFileSync(file, "utf-8")).entries);
	} catch {
		return EMPTY_CATALOG;
	}
	catalogCache.set(file, { statKey, catalog });
	return catalog;
}

/** Keeps the entries that actually carry a translation (non-empty msgstr). */
function catalogOf(entries: readonly { msgid: string; msgstr: string }[]): TranslationCatalog {
	const catalog = new Map<string, string>();
	for (const entry of entries) {
		if (entry.msgstr !== "") catalog.set(entry.msgid, entry.msgstr);
	}
	return catalog;
}

/**
 * The translated view of a content page: `rawMarkdown` and `frontmatter` are
 * carried over untouched (the verbatim source is never translated), only the
 * sections and their elements pass through the catalog. With nothing recorded
 * for the locale, the same object is returned.
 */
export function applyTranslations(content: Content, catalog: TranslationCatalog): Content {
	if (catalog.size === 0) return content;
	return { ...content, sections: translateSections(content.sections, catalog) };
}

function translateSections(sections: FiveMarkdowns, catalog: TranslationCatalog): FiveMarkdowns {
	return sections.map((section) => translateSection(section, catalog));
}

function translateSection(section: FiveMarkdown, catalog: TranslationCatalog): FiveMarkdown {
	const translated: FiveMarkdown = {
		ComponentName: section.ComponentName,
		rawSection: translateRawSection(section.rawSection, catalog),
		elements: translateElements(section.elements, catalog),
	};
	if (section.children !== undefined) {
		translated.children = translateSections(section.children, catalog);
	}
	return translated;
}

function translateElements(elements: FiveSection, catalog: TranslationCatalog): FiveSection {
	return elements.map((element) => translateElement(element, catalog));
}

function translateElement(element: FiveElement, catalog: TranslationCatalog): FiveElement {
	if ("heading" in element) {
		const text = catalog.get(element.heading.text);
		return text === undefined ? element : { heading: { ...element.heading, text } };
	}
	if ("listItem" in element) {
		return { listItem: translateListItem(element.listItem, catalog) };
	}
	const text = catalog.get(element.paragraph);
	return text === undefined ? element : { paragraph: text };
}

/**
 * Translates one list item through its own msgid and recurses into its
 * sublist items: translation granularity stays flat, one msgid per item,
 * exactly as the maintenance pass records them (slice 2A).
 */
function translateListItem(item: FiveListItem, catalog: TranslationCatalog): FiveListItem {
	const translated: FiveListItem = {
		...item,
		text: catalog.get(item.text) ?? item.text,
	};
	if (item.nestedItems !== undefined) {
		translated.nestedItems = item.nestedItems.map((nested) => ({
			listItem: translateListItem(nested.listItem, catalog),
		}));
	}
	return translated;
}

/**
 * Rewrites a section's raw markdown with the recorded translations: source
 * strings are replaced, longest msgid first so overlapping msgids cannot
 * corrupt each other. Strings without a recorded translation stay verbatim.
 */
function translateRawSection(rawSection: string, catalog: TranslationCatalog): string {
	let result = rawSection;
	const entries = [...catalog.entries()].sort((a, b) => b[0].length - a[0].length);
	for (const [msgid, msgstr] of entries) {
		if (msgid === "" || !result.includes(msgid)) continue;
		result = result.split(msgid).join(msgstr);
	}
	return result;
}
