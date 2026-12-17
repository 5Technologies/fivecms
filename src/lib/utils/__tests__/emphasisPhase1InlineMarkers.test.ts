/**
 * CHAIN EMPHASIS — PHASE 1 red suite (TK-85 round table §3.4/§3.5/§3.6, §4
 * phase 1; Thomas, chain step 2a).
 *
 * Target module: the PURE `src/lib/utils/inlineMarkers.ts` of the frozen
 * seams (Danny TK-88 §1.1): validator = parser in one linear scan over the
 * four reserved tokens, msgstr-only, total, never throws, zero wiring.
 *
 *   RESERVED_TOKEN_RE
 *   parseMarkers(msgstr): { ok: true; tokens } | { ok: false; reason }
 *   validateMarkers(msgstr) === parseMarkers(msgstr).ok
 *   stripTokens(msgid): the token-stripping inverse of extraction
 *
 * RED POLICY — document for Danny and Chris: THE MODULE DOES NOT EXIST YET.
 * Every test in this file reaches the module through the dynamic import in
 * `loadInlineMarkers`; until `inlineMarkers.ts` lands on the branch, EVERY
 * red here is that module-not-found error and nothing else — no fixture,
 * harness or assertion-design failure is masked as, or mixed into, the red.
 * The module's exported shape is imported through the locally declared
 * contract types below: when the module lands, the suite compiles and runs
 * against the real exports with zero edit to this file.
 *
 * What this phase does NOT pin (owned by later phases, per §4):
 * - extraction (`blockMsgid`) and the migration comment: phase 2;
 * - canonical emphasis-around-strong EMITTED mdast: phase 4 (O1) — the
 *   parser only pins that both nesting spellings VALIDATE (§3.5/§3.6);
 * - the elements `marks` projection: phase 3.
 */
import { beforeAll, describe, expect, it } from "vitest";
import * as fc from "fast-check";

// ---------------------------------------------------------------------------
// The frozen seam contract (TK-88 §1.1 + §3.4/§3.5/§3.6), declared locally so
// this suite is red ONLY on the missing module, never on its own compilation.
// ---------------------------------------------------------------------------

type InlineToken =
	| { type: "text"; value: string }
	| { type: "emphasis"; children: InlineToken[] }
	| { type: "strong"; children: InlineToken[] };

type MarkerParse =
	| { ok: true; tokens: InlineToken[] }
	| { ok: false; reason: "unclosed" | "stray-closer" | "crossing" | "empty-pair" };

type InlineMarkersModule = {
	RESERVED_TOKEN_RE: RegExp;
	parseMarkers: (msgstr: string) => MarkerParse;
	validateMarkers: (msgstr: string) => boolean;
	stripTokens: (msgid: string) => string;
};

let inlineMarkers: InlineMarkersModule;

beforeAll(async () => {
	inlineMarkers = (await import("../inlineMarkers.js")) as unknown as InlineMarkersModule;
});

/** The four malformed msgstrs, verbatim from the frozen @emphasis outline. */
const MALFORMED_CASES: readonly {
	readonly msgstr: string;
	readonly reason: "unclosed" | "stray-closer" | "crossing" | "empty-pair";
}[] = [
	{ msgstr: "Des {em}changements majeurs dans l'univers.", reason: "unclosed" },
	{ msgstr: "Des changements majeurs {/em}dans l'univers.", reason: "stray-closer" },
	{
		msgstr: "{em}Des {strong}changements{/em} majeurs{/strong} dans l'univers.",
		reason: "crossing",
	},
	{ msgstr: "Des {em}{/em}changements majeurs dans l'univers.", reason: "empty-pair" },
];

// ---------------------------------------------------------------------------
// Table suite — the four malformed families (§3.4), each with its reason tag.
// ---------------------------------------------------------------------------

describe("inlineMarkers — malformed msgstr table (decision 4)", () => {
	for (const { msgstr, reason } of MALFORMED_CASES) {
		it(`parseMarkers classifies "${msgstr}" as ${reason}`, () => {
			expect(inlineMarkers.parseMarkers(msgstr)).toEqual({ ok: false, reason });
		});
	}

	for (const { msgstr, reason } of MALFORMED_CASES) {
		it(`validateMarkers rejects the ${reason} msgstr "${msgstr}"`, () => {
			expect(inlineMarkers.validateMarkers(msgstr)).toBe(false);
		});
	}
});

// ---------------------------------------------------------------------------
// Zero-pair validity (§3.5) and literal braces (§3.2) — the msgstr side.
// ---------------------------------------------------------------------------

describe("inlineMarkers — zero-pair msgstrs are valid (decision 5)", () => {
	it("a pair-less French msgstr parses as one full-text token", () => {
		const msgstr = "Des changements majeurs dans l'univers.";
		expect(inlineMarkers.parseMarkers(msgstr)).toEqual({
			ok: true,
			tokens: [{ type: "text", value: msgstr }],
		});
	});

	it("validateMarkers is total on the msgstr alone — no msgid, no pair parity", () => {
		// The signature itself is the contract: parseMarkers/validateMarkers
		// take ONE argument (the msgstr), so a pair-count comparison against
		// the msgid is structurally impossible (§3.5 "never, ever").
		expect(inlineMarkers.parseMarkers.length).toBe(1);
		expect(inlineMarkers.validateMarkers.length).toBe(1);
		// A msgstr with TWO pairs is valid whatever its msgid holds (§3.5).
		expect(inlineMarkers.validateMarkers("{em}un{/em} {em}deux{/em}")).toBe(true);
	});
});

describe("inlineMarkers — literal braces are never tokenized (§3.2, D1 pin)", () => {
	it("an unbalanced non-reserved brace pair is plain text", () => {
		const msgstr = "Nous écrivons {des accolades} littérales.";
		expect(inlineMarkers.parseMarkers(msgstr)).toEqual({
			ok: true,
			tokens: [{ type: "text", value: msgstr }],
		});
	});

	it("near-miss reserved tokens ({emx}, {/stronx}) are plain text too", () => {
		const msgstr = "keep {emx} and {/stronx} braces";
		const parsed = inlineMarkers.parseMarkers(msgstr);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect(parsed.tokens).toEqual([{ type: "text", value: msgstr }]);
	});

	it("RESERVED_TOKEN_RE matches exactly the four reserved tokens", () => {
		for (const token of ["{em}", "{/em}", "{strong}", "{/strong}"]) {
			expect(inlineMarkers.RESERVED_TOKEN_RE.test(token)).toBe(true);
		}
		for (const other of ["{emx}", "{/strongx}", "{STRONG}", "em", "{des accolades}"]) {
			expect(inlineMarkers.RESERVED_TOKEN_RE.test(other)).toBe(false);
		}
	});
});

// ---------------------------------------------------------------------------
// Nesting (§3.6): both spellings VALIDATE and the parser keeps the authored
// order — canonicalization is an EMISSION rule (mdastTranslation, phase 4 /
// O1), never a parse rewrite.
// ---------------------------------------------------------------------------

describe("inlineMarkers — nesting is valid both ways (decision 6)", () => {
	it("emphasis-around-strong parses with the authored nesting", () => {
		const parsed = inlineMarkers.parseMarkers("{em}a {strong}b{/strong} c{/em}");
		expect(parsed).toEqual({
			ok: true,
			tokens: [
				{
					type: "emphasis",
					children: [
						{ type: "text", value: "a " },
						{ type: "strong", children: [{ type: "text", value: "b" }] },
						{ type: "text", value: " c" },
					],
				},
			],
		});
	});

	it("strong-around-emphasis also validates (translator freedom)", () => {
		const parsed = inlineMarkers.parseMarkers("{strong}{em}x{/em}{/strong}");
		expect(parsed.ok).toBe(true);
	});

	it("the empty string validates as a zero-token text payload", () => {
		expect(inlineMarkers.parseMarkers("").ok).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// stripTokens — the extraction inverse (phase 2 leans on this pure module).
// ---------------------------------------------------------------------------

describe("inlineMarkers — stripTokens is the total inverse (decision 8)", () => {
	it("strips only the four reserved tokens, verbatim from the feature table", () => {
		expect(inlineMarkers.stripTokens("Ship {em}fast {strong}furious{/strong} speeds{/em}.")).toBe(
			"Ship fast furious speeds.",
		);
		expect(inlineMarkers.stripTokens("Breaking changes at the {em}universe{/em} scale.")).toBe(
			"Breaking changes at the universe scale.",
		);
	});

	it("leaves literal non-reserved braces and near-misses untouched", () => {
		expect(inlineMarkers.stripTokens("Nous écrivons {des accolades} littérales.")).toBe(
			"Nous écrivons {des accolades} littérales.",
		);
		expect(inlineMarkers.stripTokens("keep {emx} braces {/strongx}")).toBe(
			"keep {emx} braces {/strongx}",
		);
	});

	it("is idempotent", () => {
		const once = inlineMarkers.stripTokens("{em}a {strong}b{/strong}{/em}");
		expect(inlineMarkers.stripTokens(once)).toBe(once);
	});
});

// ---------------------------------------------------------------------------
// fast-check — totality, termination and structural invariants (§4 phase 1
// property demand; Danny TK-88 §4c: termination and stable classification,
// never wall-clock).
// ---------------------------------------------------------------------------

const TOKEN_ARBS = fc.constantFrom("{em}", "{/em}", "{strong}", "{/strong}");
const soupArb: fc.Arbitrary<string> = fc
	.array(fc.oneof(TOKEN_ARBS, fc.string({ maxLength: 6 })), { maxLength: 30 })
	.map((parts) => parts.join(""));

function leafTexts(tokens: readonly InlineToken[]): string[] {
	const leaves: string[] = [];
	for (const token of tokens) {
		if (token.type === "text") leaves.push(token.value);
		else leaves.push(...leafTexts(token.children));
	}
	return leaves;
}

function depthIsBounded(tokens: readonly InlineToken[], max: number): boolean {
	for (const token of tokens) {
		if (token.type !== "text") {
			if (token.children.length === 0) return false; // empty pair never round-trips (§6 probe)
			if (!depthIsBounded(token.children, max - 1)) return false;
			if (max <= 1) return false;
		}
	}
	return true;
}

describe("inlineMarkers — totality and termination property", () => {
	it("parseMarkers never throws and is total over arbitrary strings", () => {
		fc.assert(
			fc.property(fc.string(), (input) => {
				const parsed = inlineMarkers.parseMarkers(input);
				if (parsed.ok) return Array.isArray(parsed.tokens);
				return ["unclosed", "stray-closer", "crossing", "empty-pair"].includes(parsed.reason);
			}),
			{ numRuns: 300 },
		);
	});

	it("token-soup classifies into ok or one of the four reasons, never a throw", () => {
		fc.assert(
			fc.property(soupArb, (soup) => {
				const parsed = inlineMarkers.parseMarkers(soup);
				return parsed.ok || typeof parsed.reason === "string";
			}),
			{ numRuns: 300 },
		);
	});

	it("a valid parse round-trips the text: leaf concat === stripTokens input", () => {
		fc.assert(
			fc.property(soupArb, (soup) => {
				const parsed = inlineMarkers.parseMarkers(soup);
				if (!parsed.ok) return true;
				return leafTexts(parsed.tokens).join("") === inlineMarkers.stripTokens(soup);
			}),
			{ numRuns: 300 },
		);
	});

	it("a valid parse leaves no reserved token inside a text leaf and no empty marker child", () => {
		fc.assert(
			fc.property(soupArb, (soup) => {
				const parsed = inlineMarkers.parseMarkers(soup);
				if (!parsed.ok) return true;
				for (const leaf of leafTexts(parsed.tokens)) {
					if (inlineMarkers.RESERVED_TOKEN_RE.test(leaf)) return false;
				}
				return depthIsBounded(parsed.tokens, 64);
			}),
			{ numRuns: 300 },
		);
	});

	it("a 100k-char token soup terminates with a stable classification", () => {
		const huge = "x{strong}{em}y".repeat(10_000);
		const parsed = inlineMarkers.parseMarkers(huge);
		expect(parsed.ok).toBe(false);
		if (!parsed.ok)
			expect(["unclosed", "stray-closer", "crossing", "empty-pair"]).toContain(parsed.reason);
	});
});
