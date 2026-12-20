/**
 * Translated reads for the content query (features/content-translations.feature,
 * slices 1, 2A and 3).
 *
 * Source of truth: the `.po` locale files maintained by
 * `maintainLocaleFiles` (features/locale-files-maintenance.feature), laid out
 * `<localesRoot>/<pageKey>/<locale>.po` with the locales root derived from the
 * content root exactly as src/index.ts does. Both sides reuse the same
 * `PoFile` codec and the same `localeFilePath` layout (DRY: zero msgid drift).
 *
 * Contract (from the feature and the TK-52/TK-53/TK-73 arbitrations):
 * - only the structured view is translated: sections (rawSection + elements,
 *   headings, paragraphs and list items, each item on its own msgid);
 *   `rawMarkdown` stays the verbatim disk bytes, frontmatter untouched;
 * - an empty msgstr or a msgid absent from the file falls back to the source
 *   text: never an empty string, never an error, a missing file included;
 * - the catalog is memoized per locale file and revalidated against the file
 *   stat on every read, so a disk edit is served without a redeploy and the
 *   cache can never mix locales or serve stale entries.
 *
 * Slice 3 (frozen contract "arbitrage-rawsection-coherence"): the catalog is
 * applied to the section mdast by `translateMdastNodes` BEFORE stringify +
 * projection (see mdastTranslation.ts), so the two views of a section derive
 * from one translated tree. The string post-processing this replaces
 * (`translateRawSection`'s split/join over the page catalog) is gone: its four
 * defect families — word-boundary false positives, cross-section
 * contamination, msgid->msgstr chaining, markdown injection by msgstr — are
 * frozen as corrected by the seam. `translateMdastNodes` is re-exported here
 * as the module seam its unit suite prescribes.
 */
import fs from "node:fs";
import path from "node:path";
import { getContentsClass } from "./getContents.js";
import { validateMarkers } from "./inlineMarkers.js";
import { localeFilePath } from "./maintainLocaleFiles.js";
import { PoFile } from "./poFile.js";

export { translateMdastNodes } from "./mdastTranslation.js";

/** msgid -> non-empty, marker-validated msgstr for one page x locale. */
export type TranslationCatalog = Map<string, string>;

/** An empty catalog: the source text is served everywhere. */
const EMPTY_CATALOG: TranslationCatalog = new Map();

/** Memoized catalog per locale file, revalidated against the file stat. */
const catalogCache = new Map<string, { statKey: string; catalog: TranslationCatalog }>();

/**
 * The locales root, the single data-root seam of the whole runtime (startup
 * maintenance, translated reads and the editing writes all resolve through
 * this function - DRY, one source of truth for where `.po` files live).
 *
 * Default (variable unset or blank): derived from the content root exactly as
 * src/index.ts has always done - byte-identical resolution, zero observable
 * change. Deployment override: `FIVECMS_LOCALES_ROOT`, an explicit path to
 * the runtime locale tree (relative values resolve against the process
 * working directory). This is the persistence seam that keeps the live `.po`
 * tree out of the gitignored, build-rewritten `dist/data` artifact; the
 * convention is documented in the README ("Locale persistence at
 * deployment") and in the TK-97 design doc "danny-data-root-dry-run".
 */
export function localesRoot(): string {
	const configured = process.env.FIVECMS_LOCALES_ROOT?.trim();
	if (configured !== undefined && configured !== "") return path.resolve(configured);
	return path.resolve(getContentsClass.CONTENT_PATH, "..", "locales");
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

/**
 * Keeps the entries that actually carry a translation: a non-empty msgstr
 * that validates at catalog build (§3.4 — a malformed marker msgstr never
 * enters the catalog; its block falls through the existing miss path, zero
 * new fallback branches at serve time). Validation rides the stat-memoized
 * build: one scan per file change, never per request.
 */
function catalogOf(entries: readonly { msgid: string; msgstr: string }[]): TranslationCatalog {
	const catalog = new Map<string, string>();
	for (const entry of entries) {
		if (entry.msgstr === "" || !validateMarkers(entry.msgstr)) continue;
		catalog.set(entry.msgid, entry.msgstr);
	}
	return catalog;
}
