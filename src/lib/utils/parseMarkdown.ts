import remarkParse from "remark-parse";
import { unified } from "unified";
import { List, ListItem, PhrasingContent, Root, RootContent } from "mdast";
import remarkStringify from "remark-stringify";
import { nodeText } from "./mdastText.js";
import { COMPONENT_MARKER_END, COMPONENT_MARKER_START } from "./componentMarkers.js";
import { translateMdastNodes } from "./mdastTranslation.js";
import type { TranslationCatalog } from "./contentTranslations.js";

export type FiveMarkdowns = FiveMarkdown[];

export type FiveMarkdown = {
	ComponentName: string;
	rawSection: string;
	elements: FiveSection;
	children?: FiveMarkdowns;
};

export type FiveSection = FiveElement[];

export type FiveElement =
	| {
			heading: FiveHeading;
	  }
	| {
			paragraph: string;
			markdownText: string;
			marks: FiveInlineMark[];
	  }
	| FiveListItemElement;

/** The `Element` union carrier for a list item (GraphQL `FiveListItemElement`). */
export type FiveListItemElement = {
	listItem: FiveListItem;
};

export type FiveHeading = {
	level: 1 | 2 | 3 | 4 | 5 | 6;
	text: string;
	markdownText: string;
	marks: FiveInlineMark[];
};

/**
 * One additive inline-emphasis span of an element's flat text (TK-85 round
 * table decision 7, §3.7): the emphasis/strong span of the source tree, in
 * the SAME document order as the inline nodes, with offsets measured in CODE
 * POINTS of the flat text (COL ruling 8 — not UTF-16 code units). `marks` is
 * additive on the three existing element types: no new member of the
 * `FiveElement` union, which would silently drop formatted elements from
 * Five's inline fragments at the wire level.
 */
export type FiveInlineMark = {
	style: "emphasis" | "strong";
	start: number;
	end: number;
};

/** The number of CODE POINTS of a string (COL ruling 8: marks' offset unit). */
function codePointLength(value: string): number {
	return Array.from(value).length;
}

function inlineMarkdown(nodes: readonly PhrasingContent[]): string {
	return unified()
		.use(remarkStringify)
		.stringify({
			type: "root",
			children: [{ type: "paragraph", children: [...nodes] }],
		})
		.trim();
}

function markdownOf(node: RootContent): string {
	if (node.type === "heading" || node.type === "paragraph") {
		return inlineMarkdown(node.children);
	}
	return unified()
		.use(remarkStringify)
		.stringify({ type: "root", children: [node] })
		.trim();
}

/**
 * The additive `marks` of an mdast subtree, positioned against the flat text
 * the same walk produces: a pre-order traversal, one span per emphasis/strong
 * node at the cursor of its own flattened text, nested spans riding inside
 * their parent's span. The cursor advances by the `nodeText` length of every
 * visited node, so the offsets stay aligned with the flat texts the
 * projection serves (both go through the same frozen `nodeText` — DRY, zero
 * drift). The author's nesting is preserved as parsed — the projection
 * renders intervals, it never rewrites structure (canonical
 * emphasis-around-strong emission is a phase 4 rule, TK-100 §8).
 *
 * @param nodes - The children to walk, in document order.
 * @param base - The code-point cursor where `nodes` start in the flat text.
 * @returns {FiveInlineMark[]} The spans, outer before inner, document order.
 */
function inlineMarks(nodes: readonly RootContent[], base: number): FiveInlineMark[] {
	const marks: FiveInlineMark[] = [];
	let cursor = base;
	for (const node of nodes) {
		const length = codePointLength(nodeText(node));
		if (node.type === "emphasis" || node.type === "strong") {
			marks.push({ style: node.type, start: cursor, end: cursor + length });
		}
		marks.push(...inlineMarks(childrenOf(node), cursor));
		cursor += length;
	}
	return marks;
}

/** The children of a parent node as a walkable list (leaf nodes: none). */
function childrenOf(node: RootContent): readonly RootContent[] {
	return "children" in node ? node.children : [];
}

/** The kind of the list an item belongs to (GraphQL `ListItemKind` enum). */
export type FiveListItemKind = "UNORDERED" | "ORDERED";

/**
 * One list item of the structured view (features/content-translations.feature,
 * slice 2A): the kind of its own list, its 1-based position within that list,
 * its text, and the items of any sublist it contains through `nestedItems`.
 * The text is derived with the same `nodeText` extraction as the locale
 * maintenance pass, so it matches the recorded msgids exactly.
 */
export type FiveListItem = {
	listKind: FiveListItemKind;
	position: number;
	text: string;
	markdownText: string;
	marks: FiveInlineMark[];
	nestedItems?: FiveListItemElement[];
};

/**
 * The text and the additive `marks` a list item presents, from ONE walk of
 * its non-list children: the text stays byte-identical to the historical
 * extraction (the `nodeText` concatenation, trimmed) — the msgid the locale
 * maintenance pass records for the item — and the mark offsets are positions
 * in that same trimmed text, shifted by the leading whitespace the trim
 * removes. A code-point cursor accumulates the per-block `nodeText` lengths,
 * exactly as the flat text itself accumulates them.
 */
function projectListItemContent(item: ListItem): {
	text: string;
	markdownText: string;
	marks: FiveInlineMark[];
} {
	const blocks = item.children.filter((child) => child.type !== "list");
	const marks: FiveInlineMark[] = [];
	let flat = "";
	for (const block of blocks) {
		marks.push(...inlineMarks(childrenOf(block), codePointLength(flat)));
		flat += nodeText(block);
	}
	const text = flat.trim();
	const markdownText = blocks.map(markdownOf).join("\n\n").trim();
	const shift = codePointLength(flat) - codePointLength(flat.trimStart());
	return text === flat
		? { text, markdownText, marks }
		: {
				text,
				markdownText,
				marks: marks.map((mark) => ({ ...mark, start: mark.start - shift, end: mark.end - shift })),
			};
}

export class ParseMarkdown {
	/**
	 * Parses a Markdown string into a structured AST using remark-parse.
	 *
	 * The optional `catalog` (slice 3, frozen contract) translates the mdast
	 * BEFORE stringify + projection, so `rawSection` and `elements` are two
	 * views of one translated tree. With no catalog (or an empty one) the
	 * source tree is passed through untouched.
	 *
	 * @param {string} md - The raw Markdown content to parse.
	 * @param {TranslationCatalog} [catalog] - msgid -> non-empty msgstr for the
	 *   page x locale being served; absent or empty serves the source.
	 * @returns {FiveMarkdowns} An array of processed content sections, each representing
	 *   a component block defined by `--"ComponentName` and `"--` markers.
	 */
	static parseMarkdown(md: string, catalog?: TranslationCatalog): FiveMarkdowns {
		const rawSection: Root = unified().use(remarkParse).parse(md);

		const nodes =
			catalog === undefined || catalog.size === 0
				? rawSection.children
				: translateMdastNodes(rawSection.children, catalog);

		const parsedMarkdown: FiveMarkdowns = this.getSections(nodes);

		return parsedMarkdown;
	}

	/**
	 * Splits the MDAST into multiple sections by repeatedly extracting content
	 * between component markers (`--"ComponentName` and `"--`).
	 *
	 * Each section is parsed into a `FiveMarkdown` object and collected into an array.
	 *
	 * @param {RootContent[]} mdast - The array of MDAST nodes to process.
	 * @returns {FiveMarkdowns} An array of parsed component sections.
	 */
	static getSections(mdast: RootContent[]): FiveMarkdowns {
		const sections: FiveMarkdowns = [];

		while (mdast.length > 1) {
			const { endIndex, section } = this.getSection(mdast);
			sections.push(section);
			mdast.splice(0, endIndex);
		}

		return sections;
	}

	/**
	 * Extracts a single content section from the MDAST by locating the first component marker.
	 * Parses the section into a structured `FiveMarkdown` object and returns it with its end index.
	 *
	 * @param {RootContent[]} mdast - The array of MDAST nodes to process.
	 * @returns {{ endIndex: number; section: FiveMarkdown }} An object containing:
	 *   - `endIndex`: The index where the section ends (used for slicing).
	 *   - `section`: The transformed `FiveMarkdown` object with component name, content elements, and nested children.
	 */
	static getSection(mdast: RootContent[]): { endIndex: number; section: FiveMarkdown } {
		const startIndex = this.findStartIndex(mdast);
		const endIndex = this.findEndIndex({ mdast, startIndex });

		const mdastSection = mdast.slice(startIndex, endIndex);
		const transformedSection = this.transformSection(mdastSection);

		return { endIndex, section: transformedSection };
	}

	/**
	 * Finds the index where a section begins, marked by a paragraph starting with `--"`.
	 * Used to delimit the start of a component section in the Markdown AST.
	 *
	 * @param {RootContent[]} mdast - The array of MDAST nodes being processed.
	 * @returns {number} The index of the starting marker, or 0 if not found.
	 */
	static findStartIndex(mdast: RootContent[]): number {
		let index = 0;
		for (let i = 0; i < mdast.length; i++) {
			const node = mdast[i];

			if (node.type !== "paragraph") continue;
			if (node.children[0].type !== "text") continue;
			if (!node.children[0].value.startsWith(COMPONENT_MARKER_START)) continue;

			index = i;
			break;
		}

		return index;
	}

	/**
	 * Finds the index where a section ends, marked by a paragraph starting with `"--`.
	 * Used to delimit the end of a component section in the Markdown AST.
	 *
	 * @param {Object} params - The input parameters.
	 * @param {RootContent[]} params.mdast - The array of MDAST nodes being processed.
	 * @param {number} params.startIndex - The starting index to begin searching from.
	 * @returns {number} The index of the ending marker, or the end of the array if not found.
	 */
	static findEndIndex({ mdast, startIndex }: { mdast: RootContent[]; startIndex: number }): number {
		let index = mdast.length;
		for (let i = startIndex; i < mdast.length; i++) {
			const node = mdast[i];

			if (node.type !== "paragraph") continue;
			if (node.children[0].type !== "text") continue;
			if (!node.children[0].value.startsWith(COMPONENT_MARKER_END)) continue;

			index = i;
			break;
		}
		return index;
	}

	/**
	 * Turns a mdast `list` node into section-level elements: one per top-level
	 * item, in author order. Items of a nested list stay attached to the item
	 * that contains them and never surface as top-level elements.
	 *
	 * @param list - The mdast list node to expose.
	 * @returns {FiveElement[]} One `{ listItem }` element per top-level item.
	 */
	static listItemElements(list: List): FiveElement[] {
		return list.children.map((item, index) => ({
			listItem: this.toListItem(list, item, index + 1),
		}));
	}

	/**
	 * Builds the structured view of one mdast `listItem`: its list kind, its
	 * 1-based position within its own list, its text and, recursively, the
	 * items of the sublists it contains through `nestedItems`.
	 *
	 * @param list - The list node holding the item (source of the list kind).
	 * @param item - The mdast list item to transform.
	 * @param position - The 1-based position of the item within `list`.
	 * @returns {FiveListItem} The structured list item.
	 */
	static toListItem(list: List, item: ListItem, position: number): FiveListItem {
		const { text, markdownText, marks } = projectListItemContent(item);
		const listItem: FiveListItem = {
			listKind: list.ordered ? "ORDERED" : "UNORDERED",
			position,
			text,
			markdownText,
			marks,
		};

		const subLists = item.children.filter((child): child is List => child.type === "list");
		if (subLists.length > 0) {
			listItem.nestedItems = subLists.flatMap((subList) =>
				subList.children.map((subItem, index): FiveListItemElement => ({
					listItem: this.toListItem(subList, subItem, index + 1),
				})),
			);
		}

		return listItem;
	}

	/**
	 * Transforms a portion of MDAST (Markdown Abstract Syntax Tree) into a `FiveMarkdown` object.
	 *
	 * This method processes nodes to extract content, identifies component boundaries
	 * using special markers (`--"ComponentName` and `"--`), and handles nested components.
	 *
	 * @param mdast - The array of MDAST nodes to transform.
	 * @param isChildren - Indicates whether this section is a nested child component.
	 *                     Affects how nested components and end markers are handled.
	 * @returns {FiveMarkdown} The transformed section, including:
	 *   - `ComponentName`: Derived from `--"ComponentName` marker, defaults to "GenericComponent".
	 *   - `rawSection`: The reprocessed Markdown string of the section.
	 *   - `elements`: Array of parsed content.
	 *   - `children`: Nested components (if any).
	 */
	static transformSection(mdast: RootContent[], isChildren?: boolean): FiveMarkdown {
		let ComponentName = "GenericComponent";

		const elements: FiveSection = [];
		const children: FiveMarkdowns = [];

		let endIndex = mdast.length;
		for (let i = 0; i < mdast.length; i++) {
			const node = mdast[i];

			if (node.type === "thematicBreak") {
				if (!isChildren) {
					const slicedMdast = mdast.slice(i + 1);
					const nestedSection = this.transformSection(slicedMdast, true);
					children.push(nestedSection);
					i += nestedSection.elements.length;
					continue;
				}

				endIndex = i;
				break;
			}

			if (node.type === "list") {
				elements.push(...this.listItemElements(node));
				continue;
			}

			if (node.type === "heading" && !!node.children[0]) {
				elements.push({
					heading: {
						level: node.depth,
						text: nodeText(node),
						markdownText: inlineMarkdown(node.children),
						marks: inlineMarks(node.children, 0),
					},
				});
			}

			if (node.type === "paragraph" && !!node.children[0]) {
				const child = node.children[0];

				if (child.type === "text") {
					if (child.value.startsWith(COMPONENT_MARKER_START)) {
						ComponentName = child.value.replace(COMPONENT_MARKER_START, "");
						mdast.splice(i, 1);
						i--;
						continue;
					}

					if (child.value === COMPONENT_MARKER_END) {
						endIndex = i;
						break;
					}
				}

				elements.push({
					paragraph: nodeText(node),
					markdownText: inlineMarkdown(node.children),
					marks: inlineMarks(node.children, 0),
				});
			}
		}

		const rawSection = unified()
			.use(remarkStringify)
			.stringify({ type: "root", children: mdast.slice(0, endIndex) })
			.trim();

		const section: FiveMarkdown = {
			ComponentName,
			rawSection,
			elements,
		};

		if (!isChildren && children.length > 0) section.children = children;

		return section;
	}
}

export const parseMarkdown = ParseMarkdown.parseMarkdown.bind(ParseMarkdown);
export const getSections = ParseMarkdown.getSections.bind(ParseMarkdown);
export const getSection = ParseMarkdown.getSection.bind(ParseMarkdown);
export const findStartIndex = ParseMarkdown.findStartIndex.bind(ParseMarkdown);
export const findEndIndex = ParseMarkdown.findEndIndex.bind(ParseMarkdown);
export const listItemElements = ParseMarkdown.listItemElements.bind(ParseMarkdown);
export const toListItem = ParseMarkdown.toListItem.bind(ParseMarkdown);
export const transformSection = ParseMarkdown.transformSection.bind(ParseMarkdown);
