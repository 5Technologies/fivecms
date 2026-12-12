/**
 * The write side of the updateTranslation mutation
 * (features/content-translation-editing.feature, slice 2B, TK-64).
 *
 * Target: `<localesRoot>/<pageKey>/<locale>.po`, exactly the file layout the
 * maintenance pass owns - `localesRoot()` and `localeFilePath()` are reused
 * (DRY: zero layout drift between the pass, the read and the edit).
 *
 * Only the msgstr of an already recorded msgid is rewritten:
 * - the msgid must be recorded in the file of the TARGET locale (COL
 *   arbitration 1, the file-drift lock: en.po holding it does not make fr.po
 *   updatable);
 * - a missing or unreadable target file records nothing, so it fails the same
 *   sanitized "not recorded" way: the mutation never creates a locale file
 *   and never creates an entry;
 * - an empty msgstr is VALID (CEO, 2026-12-11): it returns the entry to the
 *   untranslated state, and the slice 1 read already falls back to the source;
 * - the rewrite goes through the PoFile codec (roundtrip proven by the
 *   maintenance suites): per-entry comments, entry order, header comments and
 *   all untouched entries survive;
 * - the read side memoizes catalogs behind the file stat, so the edit is
 *   visible on the next read without any restart or redeploy.
 *
 * Security contract (shared with ContentAccessError): messages name the
 * msgid, the page key and the locale in words, and raw filesystem errors -
 * which may carry absolute paths - are never propagated.
 */
import fs from "node:fs";
import { localesRoot } from "./contentTranslations.js";
import { localeFilePath } from "./maintainLocaleFiles.js";
import { PoFile, type PoCatalog, type PoEntry } from "./poFile.js";
import { TranslationEditingError, TranslationEditingErrorCode } from "./translationEditingError.js";

/** The entry an update returns: the four-field shape the feature resolves. */
export type UpdatedTranslationEntry = {
	msgid: string;
	msgstr: string;
	locale: string;
	/** The maintenance-locale-tree page key the entry lives under. */
	page: string;
};

/**
 * Sets the msgstr of an already recorded msgid in the locale file of one page.
 *
 * @param pageKey - The content-root-relative page key ("" is the home page),
 *        already validated by the read side's path validation upstream.
 * @param locale - A configured locale (enum coercion + the resolver guard
 *        rejected anything else before this call).
 * @param msgid - The source string to update; it must already be recorded in
 *        the file of `locale`, or nothing is written.
 * @param msgstr - The new translation; "" returns the entry to untranslated.
 * @returns {UpdatedTranslationEntry} The updated entry with its four fields.
 *
 * @throws {TranslationEditingError} MSGID_NOT_RECORDED when the target locale
 *         file of the page does not record the msgid (no file is created);
 *         LOCALE_FILE_IO_FAILED when an existing file cannot be written back.
 */
export function updateRecordedTranslation(
	pageKey: string,
	locale: string,
	msgid: string,
	msgstr: string,
): UpdatedTranslationEntry {
	const file = localeFilePath(localesRoot(), pageKey, locale);
	const catalog = readCatalog(file, pageKey, locale, msgid);

	const index = catalog.entries.findIndex((entry) => entry.msgid === msgid);
	if (index === -1) throw notRecorded(pageKey, locale, msgid);

	// One entry rewritten in place: order, comments and the other entries are
	// carried over untouched by the codec roundtrip.
	const entries: PoEntry[] = catalog.entries.map((entry, at) =>
		at === index ? { ...entry, msgstr } : entry,
	);

	try {
		fs.writeFileSync(file, PoFile.serialize({ ...catalog, entries }), "utf-8");
	} catch {
		// Raw fs errors may carry absolute paths: they are never propagated.
		throw new TranslationEditingError(
			`Unable to update the "${locale}" locale file of page "${pageKey}".`,
			TranslationEditingErrorCode.LOCALE_FILE_IO_FAILED,
		);
	}

	return { msgid, msgstr, locale, page: pageKey };
}

/**
 * Parses the target locale file. A missing or unreadable file records nothing
 * about any msgid, so it fails the same way an unrecorded msgid does - the
 * mutation never creates the file.
 */
function readCatalog(file: string, pageKey: string, locale: string, msgid: string): PoCatalog {
	try {
		return PoFile.parse(fs.readFileSync(file, "utf-8"));
	} catch {
		throw notRecorded(pageKey, locale, msgid);
	}
}

/** The sanitized refusal naming the msgid, the page and the locale. */
function notRecorded(pageKey: string, locale: string, msgid: string): TranslationEditingError {
	return new TranslationEditingError(
		`Translation "${msgid}" is not recorded by the "${pageKey}" page for the locale "${locale}".`,
		TranslationEditingErrorCode.MSGID_NOT_RECORDED,
	);
}
