/**
 * RED unit tests for the exported seam pinned by the frozen slice 3 contract
 * (TK-73 arbitration, "arbitrage-rawsection-coherence"): the pure mdast -> mdast
 * function
 *
 *   translateMdastNodes(nodes: RootContent[], catalog: TranslationCatalog): RootContent[]
 *
 * the implementation (option D, hardened form (a)) must apply to a section's
 * mdast before stringify + projection, so the raw section and the elements of a
 * section become two views of ONE translated tree. Module placement is Danny's
 * choice; this suite sits next to the module its name prescribes
 * (src/lib/utils/contentTranslations.ts) — Danny may re-point the import if he
 * chooses another module, the assertions themselves are module-agnostic.
 *
 * RED BY DESIGN (TK-79, chain v2 step 2): `translateMdastNodes` is not exported
 * yet, so importing it from the existing module is the valid TypeScript red the
 * mission sanctions ("l'import d'un module inexistant = rouge valide en TS").
 * The whole file is red at import until the seam lands; no assertion here has
 * been weakened to accommodate the current split/join post-processing.
 *
 * Replacement rule (a), frozen: only blocks that already project losslessly —
 * a heading or paragraph whose children are a single text node, and list items
 * likewise — are replaced, looked up by nodeText(block).trim() (the same
 * extractor as the maintenance pass: DRY, zero msgid drift). Formatted/inline
 * blocks stay source in both views (pinned known limitation, out of scope).
 * Zero mutation of the input, zero new runtime dependency.
 *
 * Named regression corpus (minimal counter-examples of the TK-73 thread —
 * Thomas 9afb2556 counter-examples 1-3, COL triage 5c7c1f52 confirmation,
 * Guy ecf79dc2 markdown-injection risk): Fast/Fastest word boundary,
 * page-wide cross-section contamination, Install->Run->Lancer chaining,
 * "Not *so* fast" syntax injection.
 */
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import type { Heading, List, ListItem, Paragraph, RootContent, Text } from "mdast";
import { translateMdastNodes, type TranslationCatalog } from "../contentTranslations.js";
import { nodeText } from "../mdastText.js";

// ---------------------------------------------------------------------------
// mdast fixtures (hand-built: the seam is pure mdast -> mdast, no parsing)
// ---------------------------------------------------------------------------

function text(value: string): Text {
	return { type: "text", value };
}

function paragraph(value: string): Paragraph {
	return { type: "paragraph", children: [text(value)] };
}

function heading(depth: 1 | 2 | 3 | 4 | 5 | 6, value: string): Heading {
	return { type: "heading", depth, children: [text(value)] };
}

/** A tight mdast list item wraps its content in a paragraph (remark shape). */
function item(value: string): ListItem {
	return { type: "listItem", children: [{ type: "paragraph", children: [text(value)] }] };
}

function bullet(items: string[]): List {
	return {
		type: "list",
		ordered: false,
		spread: false,
		children: items.map(item),
	};
}

function numbered(items: string[]): List {
	return {
		type: "list",
		ordered: true,
		spread: false,
		children: items.map(item),
	};
}

/** Every text-node value of the tree, in document order. */
function textValues(nodes: RootContent[]): string[] {
	const values: string[] = [];
	for (const node of nodes) {
		if (node.type === "text") values.push(node.value);
		else if ("children" in node) values.push(...textValues(node.children));
	}
	return values;
}

function catalogOf(entries: [string, string][]): TranslationCatalog {
	return new Map(entries);
}

// ---------------------------------------------------------------------------
// Identity and purity
// ---------------------------------------------------------------------------

describe("translateMdastNodes — identity and purity", () => {
	it("an empty catalog is the identity", () => {
		const nodes: RootContent[] = [
			heading(2, "Fast"),
			paragraph("Fast cars win."),
			bullet(["Fast", "Fastest thing"]),
		];
		const translated = translateMdastNodes(nodes, new Map());
		expect(translated).toEqual(nodes);
	});

	it("a catalog with no matching msgid is the identity", () => {
		const nodes: RootContent[] = [paragraph("Fast cars win."), bullet(["Fast"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Our Mission", "Notre mission"]]));
		expect(translated).toEqual(nodes);
	});

	it("the input tree is never mutated", () => {
		const nodes: RootContent[] = [heading(1, "Fast"), bullet(["Fast", "Reliable"])];
		const before = JSON.parse(JSON.stringify(nodes)) as RootContent[];
		translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		expect(nodes).toEqual(before);
	});

	it("a formatted block stays source (rule (a): single-text-child blocks only)", () => {
		// The TK-73 known limitation (Guy ecf79dc2, COL deferral): the msgid
		// flattened by nodeText never matches a formatted block, so neither
		// view rewrites it. Pinned as a source-preserving limitation.
		const formatted: Paragraph = {
			type: "paragraph",
			children: [text("We are "), { type: "emphasis", children: [text("fast")] }],
		};
		const nodes: RootContent[] = [formatted];
		const translated = translateMdastNodes(
			nodes,
			catalogOf([["We are fast", "Nous sommes rapides"]]),
		);
		expect(translated).toEqual(nodes);
	});
});

// ---------------------------------------------------------------------------
// The four defect families of the TK-73 round table
// ---------------------------------------------------------------------------

describe("translateMdastNodes — word boundary (Thomas 9afb2556 counter-example 1)", () => {
	it("a msgid never rewrites a longer block containing it", () => {
		const nodes: RootContent[] = [bullet(["Fast", "Fastest thing"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		expect(textValues(translated)).toEqual(["Rapide", "Fastest thing"]);
	});

	it("the decision key is the whole trimmed block text, not a substring", () => {
		const nodes: RootContent[] = [paragraph("Fast cars win.")];
		const translated = translateMdastNodes(
			nodes,
			catalogOf([
				["Fast", "Rapide"],
				["fast", "rapide"],
			]),
		);
		expect(translated).toEqual(nodes);
	});
});

describe("translateMdastNodes — per-section scope (Thomas 9afb2556 counter-example 2, COL 5c7c1f52)", () => {
	it("the page catalog leaves other blocks of the section source", () => {
		// D makes cross-section contamination structurally impossible: the raw
		// section derives from this tree, and only whole blocks matching their
		// own msgid are replaced. Feeding the page-wide catalog to this
		// section's tree must still rewrite nothing but the exact msgid blocks.
		const nodes: RootContent[] = [bullet(["Fast"]), paragraph("Fast cars win.")];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		expect(textValues(translated)).toEqual(["Rapide", "Fast cars win."]);
	});
});

describe("translateMdastNodes — chained catalog (Thomas 9afb2556 counter-example 3, COL 5c7c1f52)", () => {
	it("each source string receives exactly one decision, in a single pass", () => {
		// {"Install": "Run", "Run": "Lancer"}: today split/join chains the
		// injected "Run" into "Lancer" twice; the seam decides once per source
		// block and never re-reads its own output.
		const nodes: RootContent[] = [numbered(["Install", "Configure", "Run"])];
		const translated = translateMdastNodes(
			nodes,
			catalogOf([
				["Install", "Run"],
				["Run", "Lancer"],
			]),
		);
		expect(textValues(translated)).toEqual(["Run", "Configure", "Lancer"]);
	});
});

describe("translateMdastNodes — markdown msgstr (Guy ecf79dc2, frozen escape rule)", () => {
	it("a msgstr carrying markdown characters is assigned literally to the text node", () => {
		// At the seam the translation lands in an mdast TEXT node value, so it
		// is content by construction: remark-stringify escapes it when the raw
		// section is rebuilt, and it can never become syntax.
		const nodes: RootContent[] = [bullet(["Fast"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Not *so* fast"]]));
		expect(textValues(translated)).toEqual(["Not *so* fast"]);
	});

	it("markdown-significant msgstr variants stay literal text", () => {
		const nodes: RootContent[] = [paragraph("Run")];
		const translated = translateMdastNodes(
			nodes,
			catalogOf([["Run", "_Lancer_ une `etape` [vers](x)"]]),
		);
		expect(textValues(translated)).toEqual(["_Lancer_ une `etape` [vers](x)"]);
	});
});

describe("translateMdastNodes — fallback in both views (frozen CEO answer)", () => {
	it("a msgid absent from the catalog leaves the block source", () => {
		const nodes: RootContent[] = [bullet(["Fast", "Reliable"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		expect(textValues(translated)).toEqual(["Rapide", "Reliable"]);
	});

	it("an empty msgstr in the catalog is treated as no translation at all", () => {
		// loadCatalog filters empty msgstrs upstream; the seam must be robust
		// to one slipping through: an empty replacement is never served.
		const nodes: RootContent[] = [bullet(["Fast", "Reliable"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", ""]]));
		expect(textValues(translated)).toEqual(["Fast", "Reliable"]);
	});
});

describe("translateMdastNodes — overlapping msgids, longest first", () => {
	it("the whole-block match wins over an overlapping shorter msgid", () => {
		const nodes: RootContent[] = [paragraph("Fast cars win."), bullet(["Fast"])];
		const translated = translateMdastNodes(
			nodes,
			catalogOf([
				["Fast", "Rapide"],
				["Fast cars win.", "Les voitures rapides gagnent."],
			]),
		);
		expect(textValues(translated)).toEqual(["Les voitures rapides gagnent.", "Rapide"]);
	});

	it("the block text is trimmed for the lookup but the replacement is the msgstr", () => {
		const fastItem = item("Fast");
		const nodes: RootContent[] = [
			{ type: "list", ordered: false, spread: false, children: [fastItem] },
		];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		expect(textValues(translated)).toEqual(["Rapide"]);
	});
});

describe("translateMdastNodes — structure preservation", () => {
	it("heading levels and list kinds survive replacement", () => {
		const nodes: RootContent[] = [heading(3, "Fast"), numbered(["Fast"]), bullet(["Fast"])];
		const translated = translateMdastNodes(nodes, catalogOf([["Fast", "Rapide"]]));
		const [headingNode, orderedList, unorderedList] = translated as [Heading, List, List];
		expect(headingNode.type).toBe("heading");
		expect(headingNode.depth).toBe(3);
		expect(orderedList.type).toBe("list");
		expect(orderedList.ordered).toBe(true);
		expect(unorderedList.type).toBe("list");
		expect(unorderedList.ordered).toBe(false);
		expect(textValues(translated)).toEqual(["Rapide", "Rapide", "Rapide"]);
	});
});

// ---------------------------------------------------------------------------
// Seam-level properties (fast-check, devDependency only) — P3 idempotence and
// P4 skeleton preservation decided directly on translateMdastNodes. Full P1/P2
// over the served views are decided at the integration seam in
// contentTranslations.property.test.ts.
//
// P3 is quantified on chain-free catalogs: the msgstr alphabet is disjoint from
// the msgid alphabet, so no output can ever re-match a msgid. Chain catalogs
// break strict re-application idempotence under ANY single-pass semantics —
// that is exactly the Install->Run->Lancer case frozen above — so the pipeline
// guarantees P3 structurally (translation always reads the SOURCE tree) and the
// chain semantics themselves are pinned by the named test, not by P3.
// ---------------------------------------------------------------------------

const SOURCE_WORDS = ["Fast", "Fastest", "Run", "Runner", "Install", "Reliable", "Startup"];
const TRANSLATED_WORDS = ["Rapide", "Lancer", "Not *so* fast", "_Simple_", "a `code` b", "Fiable"];

const blockArb = fc.constantFrom(
	(word: string): RootContent => paragraph(word),
	(word: string): RootContent => heading(2, word),
	(word: string): RootContent => bullet([word]),
	(word: string): RootContent => numbered([word]),
);

const treeArb = fc
	.tuple(fc.constantFrom(...SOURCE_WORDS), blockArb)
	.chain(([word, make]) =>
		fc
			.array(fc.tuple(fc.constantFrom(...SOURCE_WORDS), blockArb), { maxLength: 4 })
			.map((more) => [make(word), ...more.map(([w, m]) => m(w))]),
	)
	.map((nodes) => nodes as RootContent[]);

const chainFreeCatalogArb = fc
	.array(fc.constantFrom(...SOURCE_WORDS), { maxLength: 4 })
	.chain((msgidKeys) =>
		fc
			.array(fc.constantFrom(...TRANSLATED_WORDS), {
				minLength: msgidKeys.length,
				maxLength: msgidKeys.length,
			})
			.map((msgstrs) =>
				catalogOf(msgidKeys.map((msgid, i): [string, string] => [msgid, msgstrs[i] ?? ""])),
			),
	);

describe("translateMdastNodes — properties (fast-check)", () => {
	it("P3 (seam): translation is idempotent on chain-free catalogs", () => {
		fc.assert(
			fc.property(treeArb, chainFreeCatalogArb, (nodes, catalog) => {
				const once = translateMdastNodes(nodes, catalog);
				const twice = translateMdastNodes(once, catalog);
				expect(twice).toEqual(once);
				return true;
			}),
			{ numRuns: 100 },
		);
	});

	it("P4 (seam): the mdast skeleton — node kinds, heading depths, list kinds — is preserved", () => {
		const shape = (node: RootContent): unknown => {
			if (node.type === "text") return "text";
			if (node.type === "heading") return { heading: node.depth };
			if (node.type === "list")
				return { list: node.ordered ? "ordered" : "unordered", items: node.children.map(shape) };
			return { [node.type]: "children" in node ? node.children.map(shape) : [] };
		};
		fc.assert(
			fc.property(treeArb, chainFreeCatalogArb, (nodes, catalog) => {
				expect(translateMdastNodes(nodes, catalog).map(shape)).toEqual(nodes.map(shape));
				return true;
			}),
			{ numRuns: 100 },
		);
	});

	it("the seam decision is a single nodeText lookup per lossless block", () => {
		// Whatever the catalog, every lossless block reads either its own
		// msgstr or, when it has no non-empty entry, its trimmed source text.
		fc.assert(
			fc.property(treeArb, chainFreeCatalogArb, (nodes, catalog) => {
				const translated = translateMdastNodes(nodes, catalog);
				const texts = textValues(translated);
				const allowed = new Set<string>([...SOURCE_WORDS, ...TRANSLATED_WORDS, ""]);
				for (const served of texts) {
					expect(allowed.has(served)).toBe(true);
				}
				expect(nodeText(translated[0] as RootContent).trim()).not.toBe("");
				return true;
			}),
			{ numRuns: 100 },
		);
	});
});
