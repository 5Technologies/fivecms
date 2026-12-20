/**
 * CHAIN EMPHASIS — PHASE 4 red suite (TK-85 round table §3.4/§3.5/§3.6 + O1,
 * §4 phase 4; Thomas, chain step 2a).
 *
 * Target capability: the extension of the frozen slice-3 rule (a) in
 * `translateMdastNodes` (Danny TK-88 §1.3/§4): the lookup key of a block is
 * `blockMsgid(block).msgid` (the ONE extractor, phase 2), the catalog owns
 * msgstr VALIDATION at build time (a malformed msgstr never enters it), and a
 * hit replaces the block's children with `tokensToMdast(...)` — text,
 * emphasis and strong nodes, with emphasis-around-strong emitted
 * canonically whichever way the msgstr spells the nesting (§3.6, O1).
 * The fallback of an invalid msgstr is the EXISTING miss path: the block is
 * carried over untouched (source in both views, never an error).
 *
 * RED POLICY — document for Danny and Chris: this file imports ONLY existing
 * modules (`translateMdastNodes` through the `contentTranslations` seam,
 * `parseMarkdown`). The catalog is still hand-built as msgid -> msgstr
 * (`catalogOfPairs`): that is today's `TranslationCatalog` value type; phase
 * 4 may retarget it to parsed tokens, and Danny's own plan budgets the
 * one-line helper adaptation in this file at that merge — the pinned
 * OBSERVABLES below are what the phase owes, not the catalog's value type.
 *
 * Red/green split for this file (justified per test):
 * - the substitution tests (paragraph/heading/list item, zero-pair, nesting,
 *   O1, collision) are RED: today a formatted block is not projectable, so
 *   rule (a) misses and the source is served — the capability is absent.
 * - the element-view half of the malformed rows additionally needs phase 3's
 *   full-flat projection; their raw-view and no-error pins are green today.
 * - the miss-path identity, the out-of-scope gate, the plain-block escape
 *   guard and the literal-braces translation are GREEN today and are pinned
 *   so phases 2-4 cannot silently move them.
 */
import { describe, expect, it } from "vitest";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Paragraph, RootContent } from "mdast";
import { translateMdastNodes, type TranslationCatalog } from "../contentTranslations.js";
import { parseMarkdown } from "../parseMarkdown.js";
import { nodeText } from "../mdastText.js";

const markdownProcessor = unified().use(remarkParse);

const MARKER_TOKENS = ["{em}", "{/em}", "{strong}", "{/strong}"] as const;

/** Today's hand-built msgid -> msgstr catalog seam (see header note). */
function catalogOfPairs(pairs: readonly (readonly [string, string])[]): TranslationCatalog {
	return new Map<string, string>(pairs.map(([msgid, msgstr]) => [msgid, msgstr]));
}

function sectionRaw(md: string, catalog: TranslationCatalog): string {
	return parseMarkdown(md, catalog)[0].rawSection;
}

function sectionParagraphElements(md: string, catalog: TranslationCatalog): string[] {
	return parseMarkdown(md, catalog)[0].elements.flatMap((element) =>
		"paragraph" in element ? [element.paragraph] : [],
	);
}

/** The authored one-section page body for the cluster's fixtures. */
function newsSection(body: string): string {
	return `--"News\n\n${body}\n\n"--`;
}

/** Inline emphasis/strong texts of the raw view, re-parsed as markdown. */
function rawInline(md: string, catalog: TranslationCatalog, kind: "emphasis" | "strong"): string[] {
	const root = markdownProcessor.parse(sectionRaw(md, catalog));
	const texts: string[] = [];
	const walk = (node: RootContent): void => {
		if (node.type === kind) texts.push(nodeText(node));
		if ("children" in node) for (const child of node.children) walk(child);
	};
	for (const child of root.children) walk(child);
	return texts;
}

/** Top-level paragraph children kinds of the raw view, re-parsed. */
function rawParagraphChildren(md: string, catalog: TranslationCatalog): string[] {
	const root = markdownProcessor.parse(sectionRaw(md, catalog));
	const paragraph = root.children[0];
	if (paragraph.type !== "paragraph") {
		throw new Error("the served raw view no longer starts with a paragraph");
	}
	return paragraph.children.map((child) => child.type);
}

/** One parsed paragraph through the pure translateMdastNodes seam. */
function translateParagraph(source: string, catalog: TranslationCatalog): Paragraph {
	const block = markdownProcessor.parse(source).children[0] as Paragraph;
	const [translated] = translateMdastNodes([block], catalog);
	return translated as Paragraph;
}

const UNIVERSE_SOURCE = "Breaking changes at the *universe* scale.";
const UNIVERSE_MSGID = "Breaking changes at the {em}universe{/em} scale.";
const NESTED_SOURCE = "Ship *fast **furious** speeds*.";
const NESTED_MSGID = "Ship {em}fast {strong}furious{/strong} speeds{/em}.";

// ---------------------------------------------------------------------------
// Substitution — a validated msgstr yields text/emphasis/strong children.
// ---------------------------------------------------------------------------

describe("Phase 4 rule (a) extension — a validated msgstr is served as an inline tree", () => {
	it("a translated paragraph moves its emphasis to the target-language position (raw view)", () => {
		const md = newsSection(UNIVERSE_SOURCE);
		const catalog = catalogOfPairs([
			[UNIVERSE_MSGID, "Des changements majeurs {em}dans l'univers{/em}."],
		]);
		expect(rawParagraphChildren(md, catalog)).toEqual(["text", "emphasis", "text"]);
		expect(rawInline(md, catalog, "emphasis")).toEqual(["dans l'univers"]);
		expect(sectionRaw(md, catalog)).not.toMatch(/\{\/?(?:em|strong)\}/);
	});

	it("the paragraph element serves the full translated flat text (with phase 3)", () => {
		const md = newsSection(UNIVERSE_SOURCE);
		const catalog = catalogOfPairs([
			[UNIVERSE_MSGID, "Des changements majeurs {em}dans l'univers{/em}."],
		]);
		expect(sectionParagraphElements(md, catalog)).toEqual([
			"Des changements majeurs dans l'univers.",
		]);
	});

	it("a translated heading substitutes the marker tree too", () => {
		const md = newsSection("## Breaking changes at the *universe* scale.");
		const catalog = catalogOfPairs([
			[UNIVERSE_MSGID, "Des changements majeurs {em}dans l'univers{/em}."],
		]);
		expect(rawInline(md, catalog, "emphasis")).toEqual(["dans l'univers"]);
	});

	it("a translated list item substitutes the marker tree too", () => {
		const md = newsSection("- Ship *fast* now.");
		const catalog = catalogOfPairs([
			["Ship {em}fast{/em} now.", "Expédiez {em}vite{/em} maintenant."],
		]);
		expect(rawInline(md, catalog, "emphasis")).toEqual(["vite"]);
	});

	it("the substitution consumes the parsed tokens, not the msgstr string", () => {
		// The pure seam: emphasis-around-strong in the msgstr becomes a real
		// mdast emphasis node wrapping the text — never one text node with
		// marker braces inside it.
		const paragraph = translateParagraph(
			UNIVERSE_SOURCE,
			catalogOfPairs([[UNIVERSE_MSGID, "Des {em}changements{/em} majeurs."]]),
		);
		expect(paragraph.children.map((child) => child.type)).toEqual(["text", "emphasis", "text"]);
		if (paragraph.children[1]?.type === "emphasis") {
			expect(nodeText(paragraph.children[1])).toBe("changements");
		}
	});
});

describe("Phase 4 rule (a) extension — a zero-pair msgstr is served without markers (decision 5)", () => {
	it("a translation that drops the emphasis arrives as one plain text child in the raw view", () => {
		const md = newsSection(UNIVERSE_SOURCE);
		const catalog = catalogOfPairs([[UNIVERSE_MSGID, "Des changements majeurs dans l'univers."]]);
		expect(rawParagraphChildren(md, catalog)).toEqual(["text"]);
		expect(rawInline(md, catalog, "emphasis")).toEqual([]);
	});

	it("and the full flat French text in the element view (with phase 3)", () => {
		const md = newsSection(UNIVERSE_SOURCE);
		const catalog = catalogOfPairs([[UNIVERSE_MSGID, "Des changements majeurs dans l'univers."]]);
		expect(sectionParagraphElements(md, catalog)).toEqual([
			"Des changements majeurs dans l'univers.",
		]);
	});
});

describe("Phase 4 rule (a) extension — nesting is emitted canonically (§3.6, O1)", () => {
	it("an emphasis-around-strong msgstr nests its strong inside the emphasis", () => {
		const md = newsSection(NESTED_SOURCE);
		const catalog = catalogOfPairs([
			[NESTED_MSGID, "Des vitesses {em}rapides {strong}ultra{/strong} soutenues{/em}."],
		]);
		expect(rawInline(md, catalog, "emphasis")).toEqual(["rapides ultra soutenues"]);
		expect(rawInline(md, catalog, "strong")).toEqual(["ultra"]);
	});

	it("an inverted strong-around-emphasis msgstr is still SERVED emphasis around strong (O1)", () => {
		const paragraph = translateParagraph(
			NESTED_SOURCE,
			catalogOfPairs([
				[NESTED_MSGID, "Des vitesses {strong}rapides {em}ultra{/em} soutenues{/strong}."],
			]),
		);
		// The emitted tree: a single emphasis child wrapping a strong child.
		expect(paragraph.children.map((child) => child.type)).toEqual(["text", "emphasis", "text"]);
		const emphasis = paragraph.children[1];
		if (emphasis.type !== "emphasis") throw new Error("no emphasis emitted");
		expect(nodeText(emphasis)).toBe("rapides ultra soutenues");
		// Declared revision (TK-103 §6 / TK-105): the canonical §3.6 shape is
		// emphasis-around-strong, i.e. text + strong + text — the shape remark
		// itself produces on re-parse. Pinning [strong] alone would force
		// nodeText(emphasis) === nodeText(strong), contradicting the pins above
		// and below. This aligns the elements view with the green cucumber O1.
		expect(emphasis.children.map((child) => child.type)).toEqual(["text", "strong", "text"]);
		const strong = emphasis.children[1];
		if (strong.type !== "strong") throw new Error("no strong emitted inside");
		expect(nodeText(strong)).toBe("ultra");
	});
});

describe("Phase 4 rule (a) extension — a plain string and its emphasized twin stay independent", () => {
	it("both blocks serve their own translation, the marked twin as an inline tree", () => {
		const md = newsSection("Hello world.\n\nHello *world*.");
		const catalog = catalogOfPairs([
			["Hello world.", "Bonjour le monde."],
			["Hello {em}world{/em}.", "Bonjour {em}monde{/em}."],
		]);
		const root = markdownProcessor.parse(sectionRaw(md, catalog));
		const paragraphs = root.children.filter((child) => child.type === "paragraph");
		expect(paragraphs).toHaveLength(2);
		const first = paragraphs[0];
		const second = paragraphs[1];
		expect(nodeText(first)).toBe("Bonjour le monde.");
		expect(first.children.map((child) => child.type)).toEqual(["text"]);
		expect(nodeText(second)).toBe("Bonjour monde.");
		expect(second.children.map((child) => child.type)).toEqual(["text", "emphasis", "text"]);
	});
});

// ---------------------------------------------------------------------------
// Malformed msgstrs — the EXISTING miss path owns the fallback (§3.4).
// ---------------------------------------------------------------------------

describe("Phase 4 malformed msgstrs — fallback is the miss path, source in both views (decision 4)", () => {
	const MALFORMED_MSGSTRS = [
		"Des {em}changements majeurs dans l'univers.",
		"Des changements majeurs {/em}dans l'univers.",
		"{em}Des {strong}changements{/em} majeurs{/strong} dans l'univers.",
		"Des {em}{/em}changements majeurs dans l'univers.",
	] as const;

	for (const msgstr of MALFORMED_MSGSTRS) {
		it(`the malformed msgstr "${msgstr}" leaves the block on the miss path — by reference`, () => {
			const block = markdownProcessor.parse(UNIVERSE_SOURCE).children[0] as Paragraph;
			const [served] = translateMdastNodes([block], catalogOfPairs([[UNIVERSE_MSGID, msgstr]]));
			// Zero new fallback branch: the catalog never holds it, the
			// existing miss returns the SAME node, never an error.
			expect(served).toBe(block);
		});
	}

	for (const msgstr of MALFORMED_MSGSTRS) {
		it(`the malformed msgstr "${msgstr}" serves the source in both views, never marker braces`, () => {
			const md = newsSection(UNIVERSE_SOURCE);
			const catalog = catalogOfPairs([[UNIVERSE_MSGID, msgstr]]);
			expect(sectionRaw(md, catalog)).toContain("Breaking changes at the *universe* scale.");
			for (const token of MARKER_TOKENS) expect(sectionRaw(md, catalog)).not.toContain(token);
			// The elements view of the untouched block: full flat text
			// (phase 3), source language, no marker braces.
			const [element] = sectionParagraphElements(md, catalog);
			expect(element).toBe("Breaking changes at the universe scale.");
		});
	}
});

// ---------------------------------------------------------------------------
// Green pins — frozen behavior phases 2-4 must not move (declared split).
// ---------------------------------------------------------------------------

describe("Phase 4 frozen pins — substitution scope equals extraction scope, guard intact", () => {
	it("PIN: an out-of-scope formatted block with a recorded flat msgstr stays source in both views", () => {
		// Danny TK-88 §5 unit: the msgstr is recorded under the frozen flat
		// key — a naive "key hit -> one text node" extension would silently
		// delete the link; the scope gate forbids it. Green today, must stay.
		const md = newsSection("Read the *release notes* on [our blog](https://example.com/blog).");
		const catalog = catalogOfPairs([
			["Read the release notes on our blog.", "Lisez les notes de version sur notre blog."],
		]);
		expect(sectionRaw(md, catalog)).toContain("[our blog](https://example.com/blog)");
	});

	it("PIN: a plain block with a markdown-bearing msgstr arrives escaped as literal text", () => {
		// The frozen slice-3 anti-injection guard under the extension: no
		// token, no structure — the msgstr lands in one text node.
		const md = newsSection("Fast");
		const catalog = catalogOfPairs([["Fast", "Not *so* fast"]]);
		expect(rawParagraphChildren(md, catalog)).toEqual(["text"]);
		const root = markdownProcessor.parse(sectionRaw(md, catalog));
		const paragraph = root.children[0];
		if (paragraph.type !== "paragraph") throw new Error("paragraph expected");
		expect(nodeText(paragraph)).toBe("Not *so* fast");
	});

	it("PIN: a literal-braces flat block is translated as a plain block, braces inert in both views", () => {
		// The D1 scenario's unit mirror: flat key, rule-(a) path, the msgstr's
		// braces are served as literal text and never become markers.
		const md = newsSection("We write {em}literal{/em} braces.");
		const catalog = catalogOfPairs([
			["We write {em}literal{/em} braces.", "Nous écrivons {des accolades} littérales."],
		]);
		const paragraph = translateParagraph("We write {em}literal{/em} braces.", catalog);
		expect(paragraph.children.map((child) => child.type)).toEqual(["text"]);
		expect(nodeText(paragraph)).toBe("Nous écrivons {des accolades} littérales.");
		const servedRaw = sectionRaw(md, catalog);
		expect(servedRaw).toContain("Nous écrivons {des accolades} littérales.");
		for (const token of MARKER_TOKENS) expect(servedRaw).not.toContain(token);
	});
});
