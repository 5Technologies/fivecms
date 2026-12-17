/**
 * The ONE msgid site of the gettext chain (TK-85 round table §3.2/§3.3,
 * chain plan §4 phase 2; Thomas phase 2 suite group 1).
 *
 * `blockMsgid(node) -> { kind, msgid }` decides, once and for every caller,
 * how a presented mdast block becomes a msgid:
 *
 * - `kind: "markers"` — the block's inline content is entirely made of
 *   `text` / `emphasis` / `strong` nodes, so the emphasis structure can be
 *   carried in the msgid itself as the canonical `{em}` / `{strong}` tokens
 *   (§3.1). Spellings normalize: `*`/`_` -> `{em}`, `**`/`__` -> `{strong}`;
 *   the author's raw text bytes pass through untouched (values are emitted
 *   verbatim, never re-serialized). A plain paragraph is `markers` too, with
 *   a msgid byte-identical to the flat one — exact hits keep working (§5).
 * - `kind: "flat"` — everything else: ANY other inline node (link, inlineCode,
 *   image, autolink, html, and the hard `break` whose flat path fuses the
 *   surrounding text because nodeText contributes nothing for it), block-level
 *   wrappers (blockquote, table, ...), nodes with a raw `value` (code, html)
 *   and text containing a reserved token LITERALLY (§3.2, the M6 corollary:
 *   a literal `{em}` in the source is author bytes, not structure). The msgid
 *   is then `nodeText(node).trim()`, byte-frozen with the historical flat
 *   extraction, so the CEO's existing `.po` keys survive untouched.
 *
 * The `kind` tag is DATA, the migration gate: it is never re-sniffed from the
 * msgid bytes, because a literal-braces flat msgid and a migrated markers
 * msgid can be byte-identical (§3.3). By construction, for every `markers`
 * outcome, `stripTokens(msgid)` (inlineMarkers, phase 1) returns exactly the
 * `flat` extraction of the same node — the total inverse of §3.3.
 */
import type { RootContent } from "mdast";
import { nodeText } from "./mdastText.js";
import { RESERVED_TOKEN_RE } from "./inlineMarkers.js";

/** The msgid family a block belongs to (§3.3). */
export type BlockMsgidKind = "markers" | "flat";

/** One msgid with its kind tag — the migration gate travels as data. */
export type BlockMsgid = { kind: "markers"; msgid: string } | { kind: "flat"; msgid: string };

/** Inline node types whose structure is preserved as markers (§3.2 boundary). */
const MARKER_INLINE_TYPES = new Set(["emphasis", "strong"]);

/**
 * Computes the msgid of one presented mdast block and its kind. This is the
 * single msgid computation site: maintenance extraction and (phase 4) server
 * substitution both route through it.
 */
export function blockMsgid(node: RootContent): BlockMsgid {
	const marks = inlineMarksOf(node);
	if (marks !== null) {
		// Edges are trimmed exactly like the flat path (byte-identical plain
		// msgids, §5); interior bytes and marker tokens are verbatim.
		return { kind: "markers", msgid: marks.trim() };
	}
	return { kind: "flat", msgid: nodeText(node).trim() };
}

/**
 * The markers msgid of `node`, or `null` when the block is out of the
 * emphasis-marker scope. A node with a raw `value` that is not `text` (code,
 * html, math, ...) has inline structure to preserve by children: only text
 * nodes carry author bytes. Block-level children (a blockquote's paragraphs,
 * a table's rows) are not inline nodes and fall out of scope by type.
 */
function inlineMarksOf(node: RootContent): string | null {
	if ("value" in node) {
		return node.type === "text" ? escapeCheckedText(node.value) : null;
	}
	if (!("children" in node)) return null;
	return concatenateInline(node.children);
}

/**
 * Maps a list of inline nodes onto marker text, recursively for emphasis and
 * strong. Returns `null` on the first out-of-scope node type or on the first
 * text value holding a reserved token literally (§3.2: the whole block then
 * falls to the byte-frozen flat path, silent break-fusion included).
 */
function concatenateInline(children: RootContent[]): string | null {
	let out = "";
	for (const child of children) {
		if (child.type === "text") {
			const value = escapeCheckedText(child.value);
			if (value === null) return null;
			out += value;
			continue;
		}
		if (!MARKER_INLINE_TYPES.has(child.type)) return null;
		const inner = "children" in child ? concatenateInline(child.children) : null;
		if (inner === null) return null;
		const opener = child.type === "emphasis" ? "{em}" : "{strong}";
		out += `${opener}${inner}${opener.replace("{", "{/")}`;
	}
	return out;
}

/**
 * Author text passes through verbatim — except when it already spells a
 * reserved token literally: that block is out of scope (decision 3), so the
 * extraction returns `null` and the caller freezes the flat bytes.
 */
function escapeCheckedText(value: string): string | null {
	return RESERVED_TOKEN_RE.test(value) ? null : value;
}
