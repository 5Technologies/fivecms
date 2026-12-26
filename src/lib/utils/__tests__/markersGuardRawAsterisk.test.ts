/**
 * RED Vitest mirrors of the frozen "msgstr raw-asterisk startup warning"
 * mini-chain contract (TK-85 ledger « markers-guard-chain-state », revision 5,
 * sections G1–G8). Chain step 2 (Thomas, TK-112), stacked on
 * feat/markers-guard-spec; the end-to-end behavior stays with the
 * @markers-guard cucumber cluster (features/markers-guard.feature) — these
 * mirrors pin the MECHANISM the cluster cannot see: the G3 predicate's
 * boundary frontier, the G1/G2/G4 candidate gates through the real pass, the
 * G5 report shape, and the G6 line format with startup/CLI parity.
 *
 * RED BY DESIGN (rouge-d'abord): the guard capability does not exist yet.
 * The named imports below (hasRawAsteriskEmphasis, formatRawAsteriskWarningLine,
 * LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED) and the G5 report fields
 * (LocaleFileReport.warnings, LocaleMaintenanceReport.rawAsteriskWarningCount)
 * are absent, so EVERY test in this file is red on the missing capability only
 * — never on the harness. tsc reports exactly the missing-export and
 * missing-field errors until Danny's additive step 6 lands them; that is the
 * contractual error set of the branch (tolerated on the branch, never on
 * staging).
 *
 * Nothing here constrains anything the freeze leaves open: the astral-code
 * point edge of the Unicode word class is deliberately NOT pinned (see the
 * audit note in the TK-112 report), and no test asserts anything about
 * summary lines (TK-108 stays out of scope per G5).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
	formatRawAsteriskWarningLine,
	hasRawAsteriskEmphasis,
	LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED,
	maintainLocaleFiles,
} from "../maintainLocaleFiles.js";
import type { LocaleMaintenanceReport } from "../maintainLocaleFiles.js";
import type { PoEntry } from "../poFile.js";
import { PoFile } from "../poFile.js";
import { runStartupLocaleMaintenance } from "../startupLocaleMaintenance.js";

/**
 * Contract-typed call aliases for the missing exports. The static named
 * imports above keep the capability absence visible to tsc (the contractual
 * TS2305/TS2724 errors of the branch); these aliases give the call sites
 * their frozen G3/G5/G6 signatures so lint stays on baseline while runtime
 * still resolves the bindings to `undefined` — every call therefore fails
 * with "not a function" until step 6 exports them. This pins signatures,
 * never behavior: no test can pass by weakening what it asserts.
 */
const hasRawAsterisk = hasRawAsteriskEmphasis as unknown as (msgstr: string) => boolean;
const formatWarningLine = formatRawAsteriskWarningLine as unknown as (
	file: string,
	msgid: string,
) => string;

// ---------------------------------------------------------------------------
// G3 — the exported predicate `hasRawAsterisk(msgstr): boolean`
// ---------------------------------------------------------------------------

/**
 * Independent reference for the frozen G3 rule (test-side oracle, readable
 * rather than fast): the FIRST qualifying opener run (preceded by non-word or
 * start, followed by a word character) may pair with ANY later run that
 * qualifies as a closer (preceded by a word character, followed by non-word
 * or end); the word class is the Unicode class [\p{L}\p{N}_]. Any pair whose
 * opener is later than the first opener is also visible from the first
 * opener, so "first opener, next fitting closer" decides pair existence.
 */
const WORD_CLASS = /[\p{L}\p{N}_]/u;

function g3Reference(msgstr: string): boolean {
	let openerEnd = -1;
	let i = 0;
	while (i < msgstr.length) {
		if (msgstr[i] !== "*") {
			i += 1;
			continue;
		}
		const start = i;
		while (i < msgstr.length && msgstr[i] === "*") i += 1;
		const prevWord = start > 0 && WORD_CLASS.test(msgstr[start - 1]);
		const nextWord = i < msgstr.length && WORD_CLASS.test(msgstr[i]);
		if (!prevWord && nextWord) {
			openerEnd = i;
			break;
		}
	}
	if (openerEnd === -1) return false;
	let j = openerEnd;
	while (j < msgstr.length) {
		if (msgstr[j] !== "*") {
			j += 1;
			continue;
		}
		const start = j;
		while (j < msgstr.length && msgstr[j] === "*") j += 1;
		const prevWord = WORD_CLASS.test(msgstr[start - 1]);
		const nextWord = j < msgstr.length && WORD_CLASS.test(msgstr[j]);
		if (prevWord && !nextWord) return true;
	}
	return false;
}

/** The frozen boundary frontier: every row is one G3 verdict. */
const G3_BOUNDARY_CASES: { msgstr: string; expected: boolean; why: string }[] = [
	{ msgstr: "*bien*", expected: true, why: "the CEO trap: a plain emphasis pair" },
	{ msgstr: "**bien**", expected: true, why: "strong pair, outer runs qualify" },
	{ msgstr: "5 * 3", expected: false, why: "spaced lone asterisk: arithmetic, not a pair" },
	{ msgstr: "5 * 3 * 2", expected: false, why: "two spaced lone asterisks: still no pair" },
	{
		msgstr: "snake*case*like",
		expected: false,
		why: "asterisks glued inside a word: neither border",
	},
	{ msgstr: "*école*", expected: true, why: "Unicode word class: accented opener is a word char" },
	{ msgstr: "«*bien*»", expected: true, why: "guillemets are non-word borders" },
	{ msgstr: "(*voir*)", expected: true, why: "parentheses are non-word borders" },
	{
		msgstr: "*a **b* c**",
		expected: true,
		why: "crossed shapes still earn the pair verdict (first opener, next closer)",
	},
	{ msgstr: "**bien", expected: false, why: "unclosed strong star: silent" },
	{ msgstr: "bien**", expected: false, why: "trailing unclosed stars: silent" },
	{ msgstr: "*note", expected: false, why: "lone leading star without a closer: silent" },
	{ msgstr: "*bien *", expected: false, why: "space before the closer: silent false negative" },
	{ msgstr: "* bien*", expected: false, why: "space after the opener: silent false negative" },
	{ msgstr: "***x***", expected: true, why: "triple runs still pair on their borders" },
	{ msgstr: "*a*b*", expected: true, why: "the outer pair qualifies regardless of the middle run" },
	{ msgstr: "a**b", expected: false, why: "glued inside a word: no border" },
	{ msgstr: "x*y*z", expected: false, why: "inner runs have word chars on both sides" },
	{
		msgstr: "*2*",
		expected: true,
		why: "\\p{N} is a word char: a glued digit pair is emphasis-shaped",
	},
	{ msgstr: "", expected: false, why: "the empty msgstr is a valid zero-pair translation" },
	{
		msgstr: "Livrez vite, mais livrez {em}bien{/em}.",
		expected: false,
		why: "no asterisk at all",
	},
	{
		msgstr: "{em}bien{/em} et *vraiment*",
		expected: true,
		why: "the predicate is token-agnostic; the G2 zero-occurrence gate is what silences this entry",
	},
];

describe("G3: hasRawAsteriskEmphasis boundary frontier", () => {
	for (const testCase of G3_BOUNDARY_CASES) {
		it(`returns ${String(testCase.expected)} for ${JSON.stringify(testCase.msgstr)} (${testCase.why})`, () => {
			expect(hasRawAsterisk(testCase.msgstr)).toBe(testCase.expected);
		});
	}

	it("never throws and always answers boolean on pathological msgstrs", () => {
		const pathological: string[] = [
			"*".repeat(100_000),
			"*".repeat(50_000) + "x" + "*".repeat(50_000),
			"a".repeat(100_000),
			"*".repeat(9_999) + "x",
			"{em}x",
			"\t*\t",
			"*".repeat(1_000) + "\n" + "*".repeat(1_000),
		];
		for (const msgstr of pathological) {
			expect(typeof hasRawAsterisk(msgstr)).toBe("boolean");
		}
	});

	it("is total: a boolean for every Unicode string, never a throw (single linear scan)", () => {
		fc.assert(
			fc.property(fc.string({ minLength: 0, maxLength: 400 }), (msgstr) => {
				return typeof hasRawAsterisk(msgstr) === "boolean";
			}),
			{ numRuns: 500 },
		);
	});

	it("equals the frozen G3 reference on star-dense strings (termination + border semantics)", () => {
		const alphabet = ["*", "a", "é", "0", "_", " ", "«", "»", "(", ")", "{", "}", "e", "m", "/"];
		fc.assert(
			fc.property(fc.array(fc.constantFrom(...alphabet), { maxLength: 80 }), (chars) => {
				const msgstr = chars.join("");
				return hasRawAsterisk(msgstr) === g3Reference(msgstr);
			}),
			{ numRuns: 5_000 },
		);
	});
});

// ---------------------------------------------------------------------------
// G1/G2/G4 — the candidate gates, driven through the REAL maintenance pass
// ---------------------------------------------------------------------------

type Workspace = {
	contentRoot: string;
	localesRoot: string;
};

const tempRoots: string[] = [];

/** Throwaway content root + locales root pair (same shape as the maintenance suites). */
function makeWorkspace(): Workspace {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-markers-guard-"));
	const workspace: Workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

/** Writes `<contentRoot>/<pageDir>/page.md` with the given Markdown body. */
function writePage(contentRoot: string, pageDir: string, body: string): void {
	const dir = pageDir === "" ? contentRoot : path.join(contentRoot, pageDir);
	fs.mkdirSync(dir, { recursive: true });
	const title = pageDir === "" ? "Home" : pageDir;
	fs.writeFileSync(
		path.join(dir, "page.md"),
		`---\ntitle: ${title}\ndescription: The ${title} page.\n---\n\n${body}`,
		"utf-8",
	);
}

/** Seeds a locale file through the repo's own PoFile codec. */
function writeLocaleEntries(
	workspace: Workspace,
	pageDir: string,
	locale: string,
	entries: PoEntry[],
): string {
	const file =
		pageDir === ""
			? path.join(workspace.localesRoot, `${locale}.po`)
			: path.join(workspace.localesRoot, pageDir, `${locale}.po`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, PoFile.serialize({ headerComments: [], entries }), "utf-8");
	return file;
}

function runPass(workspace: Workspace): LocaleMaintenanceReport {
	return maintainLocaleFiles({
		contentRoot: workspace.contentRoot,
		localesRoot: workspace.localesRoot,
		locales: ["fr"],
	});
}

function fileReportOf(report: LocaleMaintenanceReport, file: string) {
	const found = report.files.find((entry) => entry.file === file);
	if (found === undefined) throw new Error(`missing report entry for ${file}`);
	return found;
}

describe("G1/G2/G4: the candidate gates through the real pass", () => {
	it("a flat msgid with a hand-typed raw-asterisk msgstr is never a candidate (G1 stripTokens gate)", () => {
		// The kind gate alone is insufficient (Danny's correction): a plain
		// paragraph is extracted as kind "markers" with a byte-identical flat
		// msgid, so the `stripTokens(msgid) !== msgid` gate must reject it.
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Hello world\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Hello world", msgstr: "Bonjour *monde*" },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
	});

	it("a token msgid with an empty msgstr stays silent (G2: the msgstr must be non-empty)", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Livrez {em}bien{/em}.", msgstr: "" },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
	});

	it("a msgstr with valid tokens plus a residual *vraiment* stays silent (G2 zero-occurrence)", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{
				msgid: "Livrez {em}bien{/em}.",
				msgstr: "Livrez vite, mais livrez {em}bien{/em} et *vraiment*.",
			},
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
	});

	it("a malformed-token msgstr stays silent and the entry survives unchanged (G2 ratifies the malformed case)", () => {
		// Same fixture family as cucumber scenario 11: the entry holds crossing
		// tokens; it carries at least one token occurrence, so the G2
		// zero-occurrence condition silences it — and the guard never changes
		// what the pass keeps on disk.
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const malformed = "Livrez {em}bien {strong}vite{/em} vite{/strong}.";
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Livrez {em}bien{/em}.", msgstr: malformed },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
		const kept = PoFile.parse(fs.readFileSync(file, "utf-8")).entries.find(
			(entry) => entry.msgid === "Livrez {em}bien{/em}.",
		);
		expect(kept?.msgstr).toBe(malformed);
	});

	it("a zero-pair msgstr without asterisks is a legitimate translation, silent (G3 false)", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Livrez {em}bien{/em}.", msgstr: "Livrez vite." },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
	});

	it("an on-disk token entry absent from the extraction is dropped, never a candidate (G1 iterates the EXTRACTION)", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Bonjour le monde\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Autre {em}chose{/em}.", msgstr: "encore *bien*" },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([]);
		expect(report.rawAsteriskWarningCount).toBe(0);
		expect(fileReportOf(report, file).dropped).toEqual(["Autre {em}chose{/em}."]);
	});

	it("the migration-copied msgstr is scanned from the very first start (G4 COL arbitration)", () => {
		// The CEO trap surviving the §3.8 migration: a legacy FLAT key carries
		// the hand-typed emphasis msgstr; on the first start the msgid
		// migration copies it onto the derived markers msgid — and that
		// RESULTING msgstr must already earn the warning, same run.
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Livrez bien.", msgstr: "*bien*" },
		]);

		const report = runPass(workspace);

		// The pre-existing migration machinery still does its job (additive guard).
		expect(report.migratedCount).toBe(1);
		// G4: the scan targets the resulting msgstr, warning on the FIRST start.
		expect(fileReportOf(report, file).warnings).toEqual([
			{ msgid: "Livrez {em}bien{/em}.", reason: "raw-asterisk-emphasis" },
		]);
		expect(report.rawAsteriskWarningCount).toBe(1);
		const derived = PoFile.parse(fs.readFileSync(file, "utf-8")).entries.find(
			(entry) => entry.msgid === "Livrez {em}bien{/em}.",
		);
		expect(derived?.msgstr).toBe("*bien*");
	});
});

// ---------------------------------------------------------------------------
// G5 report shape + G6 frozen line format and startup/CLI parity
// ---------------------------------------------------------------------------

describe("G5/G6: report shape, frozen line format and startup parity", () => {
	/** Two flagged entries, seeded on disk in reverse of the page reading order. */
	function makeTwoFlaggedFixture(): { workspace: Workspace; file: string } {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n\nLa **structure** importe.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "La {strong}structure{/strong} importe.", msgstr: "Le plan tient sa *structure*." },
			{ msgid: "Livrez {em}bien{/em}.", msgstr: "Livrez vite, mais livrez *bien*." },
		]);
		return { workspace, file };
	}

	it("the capability flag is exported verbatim (G5)", () => {
		expect(LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED).toBe(true);
	});

	it("a flagged entry earns exactly one {msgid, reason} warning on its file report (G5 shape)", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "shipping", "Livrez *bien*.\n");
		const file = writeLocaleEntries(workspace, "shipping", "fr", [
			{ msgid: "Livrez {em}bien{/em}.", msgstr: "Livrez vite, mais livrez *bien*." },
		]);

		const report = runPass(workspace);

		expect(fileReportOf(report, file).warnings).toEqual([
			{ msgid: "Livrez {em}bien{/em}.", reason: "raw-asterisk-emphasis" },
		]);
		expect(report.rawAsteriskWarningCount).toBe(1);
	});

	it("two flagged entries warn in page reading order and the total counts them (G5 order)", () => {
		const { workspace, file } = makeTwoFlaggedFixture();

		const report = runPass(workspace);

		// Walk order is the extraction reading order, NOT the on-disk order.
		expect(fileReportOf(report, file).warnings).toEqual([
			{ msgid: "Livrez {em}bien{/em}.", reason: "raw-asterisk-emphasis" },
			{ msgid: "La {strong}structure{/strong} importe.", reason: "raw-asterisk-emphasis" },
		]);
		expect(report.rawAsteriskWarningCount).toBe(2);
	});

	it("formatRawAsteriskWarningLine renders the frozen G6 line verbatim", () => {
		expect(formatWarningLine("src/data/locales/shipping/fr.po", "Livrez {em}bien{/em}.")).toBe(
			'warning: "Livrez {em}bien{/em}." in src/data/locales/shipping/fr.po ' +
				"uses raw asterisks instead of {em}…{/em} / {strong}…{/strong} tokens",
		);
		expect(formatWarningLine("/app/locales/fr.po", "La {strong}structure{/strong} importe.")).toBe(
			'warning: "La {strong}structure{/strong} importe." in /app/locales/fr.po ' +
				"uses raw asterisks instead of {em}…{/em} / {strong}…{/strong} tokens",
		);
	});

	it("the startup sink renders every warning through that same formatter and nothing else (G5 parity)", () => {
		// Startup/CLI parity by construction: both the startup renderer and the
		// dry-run CLI must emit EXACTLY formatRawAsteriskWarningLine output,
		// one line per warning, in report order, with no summary line
		// (TK-108 stays out of scope). The CLI side is pinned through the same
		// exported formatter above; Chris covers the live CLI/boot proof at
		// delivery.
		const { workspace, file } = makeTwoFlaggedFixture();
		const lines: string[] = [];
		runStartupLocaleMaintenance({
			contentRoot: workspace.contentRoot,
			localesRoot: workspace.localesRoot,
			locales: ["fr"],
			logStartup: (message) => lines.push(message),
		});

		expect(lines).toEqual([
			formatWarningLine(file, "Livrez {em}bien{/em}."),
			formatWarningLine(file, "La {strong}structure{/strong} importe."),
		]);
	});
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});
