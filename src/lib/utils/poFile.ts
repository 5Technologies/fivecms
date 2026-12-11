/**
 * Minimal PO (gettext catalog) parse/serialize codec for the flat-file CMS
 * locale files (src/data/locales/*.po).
 *
 * Scope is the subset of the PO format the repository actually uses: a single
 * entry per block, one-line `msgid "..."` / `msgstr "..."` lines, comments and
 * blank lines allowed but not preserved on rewrite, and the standard empty
 * header entry (`msgid ""` / `msgstr ""`). Multi-line (wrapped) msgids are
 * deliberately out of scope: no locale file in this repository uses them.
 */

/** One translation entry: the source string and its (possibly empty) translation. */
export type PoEntry = {
	msgid: string;
	msgstr: string;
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

	/**
	 * Parses PO file content into its translation entries, in file order.
	 * Comments and blank lines are skipped; the empty-header entry is dropped,
	 * it is metadata and never a content string.
	 *
	 * @param content - Raw UTF-8 PO file content.
	 * @returns {PoEntry[]} The entries in the order they appear in the file.
	 */
	static parse(content: string): PoEntry[] {
		const entries: PoEntry[] = [];
		let pending: PoEntry | null = null;

		for (const line of content.split("\n")) {
			const msgid = PoFile.MSGID_LINE.exec(line);
			if (msgid !== null) {
				if (pending !== null) entries.push(pending);
				pending = { msgid: PoFile.unescape(msgid[1]), msgstr: "" };
				continue;
			}

			const msgstr = PoFile.MSGSTR_LINE.exec(line);
			if (msgstr !== null && pending !== null) {
				pending.msgstr = PoFile.unescape(msgstr[1]);
			}
		}

		if (pending !== null) entries.push(pending);

		return entries.filter((entry) => entry.msgid !== "");
	}

	/**
	 * Serializes entries back to PO content: the standard empty header first,
	 * then one `msgid`/`msgstr` block per entry, in the given order, blocks
	 * separated by a blank line (the repository's existing `.po` convention).
	 *
	 * @param entries - The entries to write, in the desired order.
	 * @returns {string} The full file content, ending with a trailing newline.
	 */
	static serialize(entries: readonly PoEntry[]): string {
		const blocks = [
			PoFile.HEADER_BLOCK,
			...entries.map(
				(entry) =>
					`msgid "${PoFile.escape(entry.msgid)}"\nmsgstr "${PoFile.escape(entry.msgstr)}"\n`,
			),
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
