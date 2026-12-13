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
 * Replacement rule (a), frozen: only blocks that already project losslessly
 * into both views — a heading or paragraph whose children are a single text
 * node, and list items likewise — are replaced; every other block (formatted
 * paragraphs, code, tables, ...) stays source in both views (the pinned known
 * limitation, deferred to its own ticket). The lookup key is
 * `nodeText(block).trim()`, the same extractor the maintenance pass records
 * msgids with (DRY, zero msgid drift).
 *
 * The function is pure: zero mutation of the input tree — an unchanged block
 * is carried over by reference, a replaced block is cloned — and zero new
 * runtime dependency.
 */
import type { Heading, List, ListItem, Paragraph, RootContent } from "mdast";
import { isComponentMarker } from "./componentMarkers.js";
import { nodeText } from "./mdastText.js";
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
 * Rule (a): a block is replaced only when it projects losslessly — a heading
 * or paragraph with exactly one text child, which is what both the `elements`
 * projection and the raw-section stringify preserve without loss. On a catalog
 * hit the block is cloned with its children set to the single translated text
 * node; on a miss (no entry, or an empty msgstr slipping through) the block is
 * carried over untouched.
 */
function translateLosslessBlock<T extends RootContent>(block: T, catalog: TranslationCatalog): T {
	if (!isLosslesslyProjecting(block)) return block;
	const msgstr = catalog.get(nodeText(block).trim());
	if (msgstr === undefined || msgstr === "") return block;
	return { ...block, children: [{ type: "text", value: msgstr }] };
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
