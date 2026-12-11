/**
 * Minimal PO (gettext catalog) parse/serialize codec for the flat-file CMS
 * locale files (src/data/locales/*.po).
 *
 * Scope is the subset of the PO format the repository actually uses: a single
 * entry per block, one-line `msgid "..."` / `msgstr "..."` lines, full-line
 * `#` comments attached to the entry they precede and preserved on rewrite
 * (round 4, features/locale-maintenance-wiring.feature: rewriting a locale
 * file keeps its comments), blank lines tolerated, and the standard empty
 * header entry (`msgid ""` / `msgstr ""`). Multi-line (wrapped) msgids are
 * deliberately out of scope: no locale file in this repository uses them.
 */

/** One translation entry: the source string, its translation and its comments. */
export type PoEntry = {
	msgid: string;
	msgstr: string;
	/** The `#` comment lines written above this entry, in file order. */
	comments?: string[];
};

/** A parsed PO file: the comments above the header entry, then the entries. */
export type PoCatalog = {
	/**
	 * The `#` comment lines above the header entry (file-level translator
	 * notes), kept on rewrite. The header entry itself is metadata and is
	 * never exposed as an entry.
	 */
	headerComments: string[];
	/** The translation entries, in the order they appear in the file. */
	entries: PoEntry[];
};

/** Single-character PO escapes used by this codec. */
const PO_UNESCAPE_MAP = new Map<string, string>([
	['"', '"'],
	["\\", "\\"],
	["n", "\n"],
	["t", "\t"],
]);

export class PoFile {
	/** The standard empty PO header, serialized as one block. */
	private static readonly HEADER_BLOCK = 'msgid ""\nmsgstr ""\n';

	/** Matches a one-line `msgid "..."` entry line (not a comment or continuation). */
	private static readonly MSGID_LINE = /^msgid "(.*)"$/;

	/** Matches a one-line `msgstr "..."` entry line (not a comment or continuation). */
	private static readonly MSGSTR_LINE = /^msgstr "(.*)"$/;

	/** Matches a full-line PO comment. */
	private static readonly COMMENT_LINE = /^#/;

	/**
	 * Parses PO file content into a catalog: the comments above the header
	 * entry, then the translation entries in file order, each carrying the
	 * comments written above it. Blank lines are skipped; the empty-header
	 * entry is dropped, it is metadata and never a content string.
	 *
	 * @param content - Raw UTF-8 PO file content.
	 * @returns {PoCatalog} The parsed catalog.
	 */
	static parse(content: string): PoCatalog {
		const entries: PoEntry[] = [];
		const headerComments: string[] = [];
		let pendingComments: string[] = [];
		let pending: PoEntry | null = null;

		for (const line of content.split("\n")) {
			if (PoFile.COMMENT_LINE.test(line)) {
				pendingComments.push(line);
				continue;
			}

			const msgid = PoFile.MSGID_LINE.exec(line);
			if (msgid !== null) {
				if (pending !== null) entries.push(pending);
				if (msgid[1] === "") {
					headerComments.push(...pendingComments);
					pending = { msgid: "", msgstr: "" };
				} else {
					pending = {
						msgid: PoFile.unescape(msgid[1]),
						msgstr: "",
						comments: pendingComments,
					};
				}
				pendingComments = [];
				continue;
			}

			const msgstr = PoFile.MSGSTR_LINE.exec(line);
			if (msgstr !== null && pending !== null) {
				pending.msgstr = PoFile.unescape(msgstr[1]);
			}
		}

		if (pending !== null) entries.push(pending);

		return { headerComments, entries: entries.filter((entry) => entry.msgid !== "") };
	}

	/**
	 * Serializes a catalog back to PO content: the file-level comments, then
	 * the standard empty header, then one `msgid`/`msgstr` block per entry in
	 * the given order, each entry preceded by its own comments, blocks
	 * separated by a blank line (the repository's existing `.po` convention).
	 *
	 * @param catalog - The header comments and the entries to write, in order.
	 * @returns {string} The full file content, ending with a trailing newline.
	 */
	static serialize(catalog: PoCatalog): string {
		const blocks: string[] = [
			[...catalog.headerComments, PoFile.HEADER_BLOCK.trimEnd()].join("\n") + "\n",
			...catalog.entries.map((entry) => {
				const comments = entry.comments ?? [];
				const lines = [
					...comments,
					`msgid "${PoFile.escape(entry.msgid)}"`,
					`msgstr "${PoFile.escape(entry.msgstr)}"`,
				];
				return lines.join("\n") + "\n";
			}),
		];
		return blocks.join("\n");
	}

	/** Escapes a raw string for a one-line PO quoted field. */
	private static escape(value: string): string {
		return value
			.replace(/\\/g, "\\\\")
			.replace(/"/g, '\\"')
			.replace(/\n/g, "\\n")
			.replace(/\t/g, "\\t");
	}

	/** Reverses {@link escape}; unknown sequences are kept verbatim. */
	private static unescape(raw: string): string {
		return raw.replace(/\\(.)/g, (match, escaped: string) => PO_UNESCAPE_MAP.get(escaped) ?? match);
	}
}

export const parsePo = PoFile.parse.bind(PoFile);
export const serializePo = PoFile.serialize.bind(PoFile);
