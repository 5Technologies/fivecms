/**
 * CHAIN EMPHASIS — PHASE 3 red suite (TK-85 round table §3.7, §4 phase 3;
 * Thomas, chain step 2a).
 *
 * Target capability: the ADDITIVE elements projection —
 * `marks: [{ style, start, end }]` (offsets in CODE POINTS, COL rulings 1
 * and 8) on the THREE existing element types (paragraph, heading, list item)
 * + the FULL flat text, and NO new member of the `FiveElement` union (adding
 * one would silently drop formatted elements from Five's inline fragments at
 * the wire level — Danny TK-88 §1.4, decision 7).
 *
 * The hard ordering invariant (§4 phase 3, non-negotiable per Danny's live
 * probe): projection lands WITH or BEFORE marker substitution — so this
 * suite runs the `parseMarkdown` seam WITHOUT any catalog, on the source
 * tree alone. If `marks` were derived from the served rawSection STRING
 * instead of the tree, these tests would pin a projection that cannot move
 * before substitution; deriving them from the tree, as the elements already
 * derive their texts, is exactly what the invariant demands. The raw view of
 * the SAME untranslated tree carries the same emphasis spans — the two views
 * put their marks on the same words before any translation is involved.
 *
 * RED POLICY — document for Danny and Chris: this file imports ONLY existing
 * modules (`parseMarkdown`, `unified`/`remark-parse`). Every red is a missing
 * projection behavior at runtime — truncated or vanished element texts, no
 * `marks` field — never a compile, fixture or harness error. Today's known
 * defect family (live-probed in the round table): formatted paragraphs vanish
 * or truncate in `elements` (`*Bold first* then plain.` → no element;
 * "See the logo at ." → "See the "). The `marks` accessor reads the additive
 * field through an optional access so a missing field throws a capability
 * message, and the suite still compiles before the field exists.
 *
 * The GraphQL-side `marks` fields (schema additive), the P1 extension and
 * the P4 amendment of the frozen property suite ride in the same phase but
 * live in src/graphql/__tests__/contentTranslations.property.test.ts
 * (declared amendment — see its header).
 */
import { describe, expect, it } from "vitest";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { RootContent } from "mdast";
import { parseMarkdown, type FiveElement } from "../parseMarkdown.js";
import { nodeText } from "../mdastText.js";

// ---------------------------------------------------------------------------
// Helpers: one-section page through the real parseMarkdown seam, code-point
// offset arithmetic (the frozen unit, COL ruling 8), and the additive-field
// accessor that fails with a capability message until phase 3 lands.
// ---------------------------------------------------------------------------

type Mark = { style: "emphasis" | "strong"; start: number; end: number };

function sectionElements(body: string): FiveElement[] {
	const md = `--"News\n\n${body}\n\n"--`;
	const sections = parseMarkdown(md);
	expect(sections, "the authored page must serve its single section").toHaveLength(1);
	return sections[0].elements;
}

function paragraphText(element: FiveElement): string {
	if (!("paragraph" in element)) {
		throw new Error("the projected element is not a paragraph carrier");
	}
	return element.paragraph;
}

/**
 * The additive `marks` field of an element, at the carrier-appropriate spot
 * (decision 7 / Danny TK-88 §1.4): next to `paragraph` on the paragraph
 * carrier, next to `text` inside `heading` and inside `listItem`. Read
 * through an optional access so the missing field fails as a capability
 * message today, without breaking this file's compilation.
 */
function marksOf(element: FiveElement): Mark[] {
	const holder: { marks?: Mark[] } =
		"paragraph" in element
			? (element as unknown as { marks?: Mark[] })
			: "heading" in element
				? (element.heading as unknown as { marks?: Mark[] })
				: (element.listItem as unknown as { marks?: Mark[] });
	if (holder.marks === undefined) {
		throw new Error(
			"the element carries no `marks` field at all — the additive inline-marks " +
				"projection (decision 7) is not served yet",
		);
	}
	return holder.marks;
}

/** First occurrence of `phrase` in `flat`, measured in CODE POINTS. */
function cpMark(flat: string, style: Mark["style"], phrase: string): Mark {
	const chars = Array.from(flat);
	const phraseChars = Array.from(phrase);
	const start = chars.findIndex((_, index) =>
		phraseChars.every((char, offset) => chars[index + offset] === char),
	);
	if (start < 0) throw new Error(`"${phrase}" does not occur in "${flat}" (bad fixture)`);
	return { style, start, end: start + phraseChars.length };
}

function markPhrases(elementText: string, marks: readonly Mark[], style: Mark["style"]): string[] {
	const chars = Array.from(elementText);
	return marks
		.filter((mark) => mark.style === style)
		.map((mark) => chars.slice(mark.start, mark.end).join(""));
}

/** The emphasis/strong node texts of the raw view of one section body. */
function rawInlineTexts(body: string, kind: "emphasis" | "strong"): string[] {
	const md = `--"News\n\n${body}\n\n"--`;
	const rawSection = parseMarkdown(md)[0].rawSection;
	const root = unified().use(remarkParse).parse(rawSection);
	const texts: string[] = [];
	const walk = (node: RootContent): void => {
		if (node.type === kind) texts.push(nodeText(node));
		if ("children" in node) for (const child of node.children) walk(child);
	};
	for (const child of root.children) walk(child);
	return texts;
}

// ---------------------------------------------------------------------------
// Full flat texts — the vanish/truncate defect family of the round table.
// ---------------------------------------------------------------------------

describe("Phase 3 projection — elements carry the FULL flat text (decision 7 fix)", () => {
	it("a formatted paragraph no longer truncates at its first text child", () => {
		const elements = sectionElements("Breaking changes at the *universe* scale.");
		expect(elements).toHaveLength(1);
		expect(paragraphText(elements[0])).toBe("Breaking changes at the universe scale.");
	});

	it("a formatted heading carries its whole flattened text", () => {
		const [element] = sectionElements("## Ship *fast **furious** speeds*");
		if (!("heading" in element)) throw new Error("expected a heading element");
		expect(element.heading.text).toBe("Ship fast furious speeds");
	});

	it("a formatted list item carries its whole flattened text", () => {
		const [element] = sectionElements("- Ship *fast* now.");
		if (!("listItem" in element)) throw new Error("expected a list item element");
		expect(element.listItem.text).toBe("Ship fast now.");
	});

	it("out-of-scope blocks present the flat text exactly as nodeText produces it (COL ruling 2)", () => {
		const cases: readonly { body: string; flat: string }[] = [
			{
				body: "Read the *release notes* on [our blog](https://example.com/blog).",
				flat: "Read the release notes on our blog.",
			},
			{ body: "Ship with the `--flag` set to *true*.", flat: "Ship with the --flag set to true." },
			{
				body: "Ship *fast*, see <https://example.com>.",
				flat: "Ship fast, see https://example.com.",
			},
			{ body: "The *word* is <b>bold</b> in html.", flat: "The word is <b>bold</b> in html." },
			{
				body: "See the *logo* at ![Five logo](https://example.com/logo.png).",
				flat: "See the logo at .",
			},
			{ body: "First *line*\\\nsecond one.", flat: "First linesecond one." },
		];
		for (const { body, flat } of cases) {
			const elements = sectionElements(body);
			expect(elements, `the block "${body}" must keep one paragraph element`).toHaveLength(1);
			expect(paragraphText(elements[0])).toBe(flat);
		}
	});
});

// ---------------------------------------------------------------------------
// The additive `marks` field on the three existing element types.
// ---------------------------------------------------------------------------

describe("Phase 3 projection — additive marks on paragraph, heading and list item", () => {
	it("a formatted paragraph marks its emphasis span in code-point offsets", () => {
		const flat = "Breaking changes at the universe scale.";
		const elements = sectionElements("Breaking changes at the *universe* scale.");
		expect(marksOf(elements[0])).toEqual([cpMark(flat, "emphasis", "universe")]);
	});

	it("a formatted heading marks emphasis around strong with overlapping ranges (document order)", () => {
		const flat = "Ship fast furious speeds";
		const [element] = sectionElements("## Ship *fast **furious** speeds*");
		if (!("heading" in element)) throw new Error("expected a heading element");
		expect(marksOf(element)).toEqual([
			cpMark(flat, "emphasis", "fast furious speeds"),
			cpMark(flat, "strong", "furious"),
		]);
	});

	it("a formatted list item marks its emphasis span", () => {
		const flat = "Ship fast now.";
		const [element] = sectionElements("- Ship *fast* now.");
		if (!("listItem" in element)) throw new Error("expected a list item element");
		expect(marksOf(element)).toEqual([cpMark(flat, "emphasis", "fast")]);
	});

	it("a plain paragraph carries the marks field as an empty list (additive on ALL elements)", () => {
		const elements = sectionElements("Hello world.");
		expect(marksOf(elements[0])).toEqual([]);
	});

	it("a literal-braces paragraph keeps its braces as text and carries no marks (§3.2/D1 pin)", () => {
		const elements = sectionElements("We write {em}literal{/em} braces.");
		expect(paragraphText(elements[0])).toBe("We write {em}literal{/em} braces.");
		expect(marksOf(elements[0])).toEqual([]);
	});

	it("offsets are code points, not UTF-16 code units (astral fixture)", () => {
		const body = "Allons 🚀 *vite* là-bas.";
		const flat = "Allons 🚀 vite là-bas.";
		const elements = sectionElements(body);
		const paragraph = paragraphText(elements[0]);
		expect(paragraph).toBe(flat);
		const [mark] = marksOf(elements[0]);
		expect(markPhrases(paragraph, marksOf(elements[0]), "emphasis")).toEqual(["vite"]);
		expect(mark).toEqual(cpMark(flat, "emphasis", "vite"));
	});
});

// ---------------------------------------------------------------------------
// Shape invariants — additive only, never a new union member, and the two
// views agree on the marked words WITHOUT any substitution (projection with
// or before substitution, §4 phase 3 hard invariant).
// ---------------------------------------------------------------------------

describe("Phase 3 projection — no new Element union member, block skeleton intact", () => {
	it("every element of a formatted section keeps one of the three existing carriers", () => {
		const KNOWN_CARRIERS = ["heading", "paragraph", "listItem"];
		// "*Bold first* then plain." is the live-probed vanish case: today its
		// paragraph element is not produced at all — post-phase 3 it must
		// come back as a PLAIN paragraph carrier, never a new union member.
		const elements = sectionElements("## Facts\n\n*Bold first* then plain.\n\n- Ship *fast* now.");
		for (const element of elements) {
			const keys = Object.keys(element);
			const carriers = keys.filter((key) => KNOWN_CARRIERS.includes(key));
			expect(
				carriers.length,
				`element ${JSON.stringify(keys)} must carry exactly one of the three known carriers`,
			).toBe(1);
			for (const key of keys) {
				expect(
					key === carriers[0] || key === "marks" || key === "markdownText",
					`element key "${key}" is a new union member or unknown field — decision 7 forbids it`,
				).toBe(true);
			}
		}
	});

	it("the block skeleton survives projection: one element per authored block, in order", () => {
		const elements = sectionElements(
			"## Facts\n\nBreaking changes at the *universe* scale.\n\nHello world.\n\n- one *star*\n- two *stars*",
		);
		expect(elements).toHaveLength(5);
		expect(elements.map((element) => Object.keys(element)[0])).toEqual([
			"heading",
			"paragraph",
			"paragraph",
			"listItem",
			"listItem",
		]);
	});

	it("the raw view and the marks of the flat view put their marks on the same words — untranslated", () => {
		const body = "Breaking changes at the *universe* scale.";
		const elements = sectionElements(body);
		const flat = paragraphText(elements[0]);
		const marked = markPhrases(flat, marksOf(elements[0]), "emphasis");
		expect(marked).toEqual(rawInlineTexts(body, "emphasis"));
		expect(marked).toEqual(["universe"]);
	});
});
