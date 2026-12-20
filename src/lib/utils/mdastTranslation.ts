/**
 * The mdast translation seam of the translated read (slice 3, frozen contract
 * "arbitrage-rawsection-coherence", TK-73 arbitration: implementation D,
 * hardened form (a)).
 *
 * `translateMdastNodes` is the single translation decision point: it rewrites
 * the page mdast BEFORE stringify + projection, so `rawSection` and
 * `elements` become two views of ONE translated tree and the four defects of
 * the round table are structurally impossible — no word-boundary substring
 * rewrite (a block is matched only by its own whole trimmed text), no
 * cross-section contamination (a "Fast cars win." paragraph is never the
 * "Fast" msgid), no msgid->msgstr chaining (one pass over the source tree,
 * the output is never re-read), no markdown injection (a msgstr lands in an
 * mdast text node, where it is content by construction and remark-stringify
 * escapes it when the raw section is rebuilt).
 *
 * Replacement rule (a) — extended by phase 4 of the emphasis chain (TK-85
 * §3.4/§3.6, chain rules adopted in round table §8 rev 14): the lookup key of
 * a block is `blockMsgid(block)` (the ONE msgid site, phase 2), and the
 * block's `kind` tag routes the substitution — the byte-frozen flat path
 * (single-text heading/paragraph, msgstr as one escaped text node) for
 * `kind: "flat"`, the validated marker-token path for `kind: "markers"`.
 * Everything outside both paths (code, tables, out-of-scope formatted
 * blocks, ...) stays source in both views, exactly as before. The flat lookup
 * key stays `nodeText(block).trim()`, the same extractor the maintenance
 * pass records flat msgids with (DRY, zero msgid drift), and the markers
 * lookup is the same extractor the maintenance pass records marker msgids
 * with (TK-99) — the three historical flatten sites remain one.
 *
 * The function is pure: zero mutation of the input tree — an unchanged block
 * is carried over by reference, a replaced block is cloned — and zero new
 * runtime dependency.
 */
import type { Heading, List, ListItem, Paragraph, PhrasingContent, RootContent } from "mdast";
import { isComponentMarker } from "./componentMarkers.js";
import { parseMarkers, type InlineToken } from "./inlineMarkers.js";
import { blockMsgid } from "./mdastMsgid.js";
import type { TranslationCatalog } from "./contentTranslations.js";

/**
 * Translates the top-level blocks of one mdast tree through the catalog.
 *
 * @param nodes - The page's top-level mdast blocks, never mutated.
 * @param catalog - The page x locale msgid -> non-empty msgstr mapping.
 * @returns {RootContent[]} The translated tree: cloned replaced blocks, other
 *          blocks carried over by reference, structure preserved.
 */
export function translateMdastNodes(
	nodes: RootContent[],
	catalog: TranslationCatalog,
): RootContent[] {
	return nodes.map((block) => translateBlock(block, catalog));
}

/**
 * The decision for one block: a component marker is structure and is skipped,
 * a list is translated item by item (the maintenance pass records one msgid
 * per item, slice 2A), any other block goes through the lossless replacement
 * rule on its whole trimmed text.
 */
function translateBlock(block: RootContent, catalog: TranslationCatalog): RootContent {
	if (isComponentMarker(block)) return block;
	if (block.type === "list") return translateList(block, catalog);
	return translateLosslessBlock(block, catalog);
}

/** One decision per item of a list; sublists recurse with the same rule. */
function translateList(list: List, catalog: TranslationCatalog): List {
	return {
		...list,
		children: list.children.map((item) => translateListItem(item, catalog)),
	};
}

/**
 * A list item is replaced through the text of its own content children (the
 * same extraction as `listStrings` upstream), and any sublist it carries
 * recurses through the item-by-item rule.
 */
function translateListItem(item: ListItem, catalog: TranslationCatalog): ListItem {
	return {
		...item,
		children: item.children.map((child) =>
			child.type === "list"
				? translateList(child, catalog)
				: translateLosslessBlock(child, catalog),
		),
	};
}

/**
 * Rule (a), phase 4 form: the lookup key of a block is `blockMsgid(block)` —
 * the ONE msgid site of the chain (phase 2) — and the block's `kind` tag
 * decides the substitution path (decision 3: the kind is DATA, never
 * re-sniffed from the msgid bytes).
 *
 * - `flat`: the byte-frozen historical path. Only blocks that already project
 *   losslessly — a heading or paragraph whose children are a single text node
 *   — are replaced, with the msgstr as one mdast text node (remark-stringify
 *   escapes its markdown characters: the anti-injection guard). Every miss
 *   (absent msgid, empty msgstr, non-projecting block) carries the block over
 *   untouched.
 * - `markers`: the msgstr must parse through the phase 1 scanner — a
 *   malformed msgstr is the SAME miss path, never an error and never a new
 *   fallback branch (decision 4; at the real read seam a malformed entry
 *   never even enters the catalog, see `catalogOf`). A validated msgstr is
 *   substituted with `tokensToMdast(...)`: text, emphasis and strong nodes,
 *   never marker braces as text and never raw mdast from msgstr bytes.
 */
function translateLosslessBlock<T extends RootContent>(block: T, catalog: TranslationCatalog): T {
	const { kind, msgid } = blockMsgid(block);
	if (kind === "flat") return translateFlatBlock(block, msgid, catalog);
	return translateMarkersBlock(block, msgid, catalog);
}

/** The frozen slice-3 rule (a) for a flat-kind block: one escaped text node. */
function translateFlatBlock<T extends RootContent>(
	block: T,
	msgid: string,
	catalog: TranslationCatalog,
): T {
	if (!isLosslesslyProjecting(block)) return block;
	const msgstr = catalog.get(msgid);
	if (msgstr === undefined || msgstr === "") return block;
	return { ...block, children: [{ type: "text", value: msgstr }] };
}

/**
 * The phase 4 marker substitution for a markers-kind block: a catalog miss
 * (absent msgid or empty msgstr) or a msgstr the phase 1 scanner rejects
 * carries the very block over by reference — the existing miss path, zero new
 * fallback branches (§3.4). A validated msgstr is replaced by its token
 * tree; every other block field (depth, ordered, checked, ...) is preserved
 * by the clone.
 */
function translateMarkersBlock<T extends RootContent>(
	block: T,
	msgid: string,
	catalog: TranslationCatalog,
): T {
	if (!isPhrasingBlock(block)) return block;
	const msgstr = catalog.get(msgid);
	if (msgstr === undefined || msgstr === "") return block;
	const parsed = parseMarkers(msgstr);
	if (!parsed.ok) return block;
	return { ...block, children: tokensToMdast(parsed.tokens) };
}

/**
 * The phase 4 emitter of the frozen contract (§3.6, O1 ruling): maps a
 * validated `InlineToken` stream (the phase 1 `parseMarkers` output) onto
 * mdast phrasing nodes. Canonicality is an EMISSION rule — a `strong` token
 * that carries `emphasis` children is emitted the canonical way around,
 * emphasis outside strong, because remark flips the inverted spelling on
 * re-serialization (§3.6 probe); a zero-pair token stream emits zero marker
 * nodes (decision 5). The anti-injection guard is structural: the only text
 * reaching the tree comes from `text` token values, which remark-stringify
 * escapes — msgstr markdown characters can never become mdast syntax.
 */
export function tokensToMdast(tokens: readonly InlineToken[]): PhrasingContent[] {
	return tokens.map(tokenToMdast);
}

/** One token onto one phrasing node, canonicalizing nesting at emission. */
function tokenToMdast(token: InlineToken): PhrasingContent {
	if (token.type === "text") return { type: "text", value: token.value };
	const children = tokensToMdast(token.children);
	if (token.type === "emphasis") return { type: "emphasis", children };
	if (children.some((child) => child.type === "emphasis")) {
		return {
			type: "emphasis",
			children: children.map((child) =>
				child.type === "emphasis" ? { type: "strong", children: child.children } : child,
			),
		};
	}
	return { type: "strong", children };
}

/**
 * True for a heading or paragraph — the block kinds a markers msgid can be
 * recorded for at extraction. Narrowing to the replacing clone: every other
 * field is preserved, only the children are rebuilt.
 */
function isPhrasingBlock<T extends RootContent>(block: T): block is T & (Paragraph | Heading) {
	return block.type === "heading" || block.type === "paragraph";
}

/**
 * True for a heading or paragraph whose children are a single text node.
 * Narrowing `T` to the replacing clone: a heading or paragraph keeps every
 * other field (depth, ordered, checked, ...) — only its children are rebuilt,
 * so the input node type is preserved by construction.
 */
function isLosslesslyProjecting<T extends RootContent>(
	block: T,
): block is T & (Paragraph | Heading) {
	if (block.type !== "heading" && block.type !== "paragraph") return false;
	return block.children.length === 1 && block.children[0].type === "text";
}
