/**
 * CHAIN EMPHASIS — PHASE 2 red suite (TK-85 round table §3.2/§3.3/§3.8, §5,
 * §4 phase 2; Thomas, chain step 2a).
 *
 * Three groups, one per frozen deliverable of the phase:
 * 1. `blockMsgid` (new module `src/lib/utils/mdastMsgid.ts`, Danny TK-88 §1.2):
 *    the ONE msgid site — `blockMsgid(node) -> { kind: "markers" | "flat",
 *    msgid }`; the `kind` tag is the migration gate, never sniffed from
 *    msgid bytes (§3.3, the M6 literal-brace corollary).
 * 2. the `syncLocaleFile` migration (§3.8) mirrored at the `.po` file level
 *    against the real `maintainLocaleFiles` seam — one Vitest test per one of
 *    the 14 cucumber @emphasis migration cases of
 *    features/locale-files-maintenance.feature.
 * 3. the §5 operational requirement: `.po` rewrites go through
 *    write-temp-then-rename (atomicity), pinned by one filesystem-level test.
 *
 * RED POLICY — document for Danny and Chris:
 * - Group 1 is red ONLY because `../mdastMsgid.js` (and `stripTokens` from
 *   the phase-1 `../inlineMarkers.js`) do not exist yet: the module is loaded
 *   through the dynamic imports below, so every group-1 failure is exactly a
 *   module-not-found error, nothing else.
 * - Groups 2 and 3 import only EXISTING modules (`maintainLocaleFiles`,
 *   `poFile`, `mdastText`): their reds are the missing migration behaviour
 *   and the missing atomic write, observable today at the `.po` file level.
 * - The migration pins that mirror the frozen Cucumber GREENS (the five
 *   out-of-scope rows, the literal-braces row, the §3.9 asymmetry row) are
 *   green today and must stay green: they pin byte-frozen behavior, not
 *   future capability.
 *
 * Seam note ("the app starts"): modeled as one call to `maintainLocaleFiles`
 * against a temporary content root + locales root — the TK-43 seam already
 * used by src/lib/utils/__tests__/maintainLocaleFiles.test.ts and approved
 * for this cluster by COL ruling 3 (TK-85 §8).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Paragraph } from "mdast";
import { maintainLocaleFiles } from "../maintainLocaleFiles.js";
import { PoFile } from "../poFile.js";
import { nodeText } from "../mdastText.js";

/** The exact machine-countable migration comment (§3.8, Danny TK-88 §3). */
const MIGRATION_COMMENT = "# msgid updated automatically: emphasis markers added";

const markdownProcessor = unified().use(remarkParse);

// ---------------------------------------------------------------------------
// Shared temp-tree helpers ("the app starts" seam).
// ---------------------------------------------------------------------------

type Workspace = { contentRoot: string; localesRoot: string };

const tempRoots: string[] = [];

function makeWorkspace(): Workspace {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-emphasis-phase2-"));
	const workspace: Workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

/** The "news" page presenting the given Markdown paragraphs, in order. */
function writeNewsPage(workspace: Workspace, paragraphs: readonly string[]): void {
	fs.mkdirSync(path.join(workspace.contentRoot, "news"), { recursive: true });
	fs.writeFileSync(
		path.join(workspace.contentRoot, "news", "page.md"),
		`---\ntitle: News\ndescription: The news page.\n---\n\n${paragraphs.join("\n\n")}\n`,
		"utf-8",
	);
}

type SeededEntry = { msgid: string; msgstr: string; comments?: string[] };

/** Seed `<localesRoot>/news/fr.po` with legacy entries BEFORE the start. */
function seedFrLocaleFile(workspace: Workspace, entries: readonly SeededEntry[]): void {
	const dir = path.join(workspace.localesRoot, "news");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(
		path.join(dir, "fr.po"),
		PoFile.serialize({ headerComments: [], entries: entries.map((e) => ({ ...e })) }),
		"utf-8",
	);
}

/** "the app starts" — one maintenance pass over the news page, locale "fr". */
function appStarts(workspace: Workspace, times = 1): void {
	for (let i = 0; i < times; i += 1) {
		maintainLocaleFiles({
			contentRoot: workspace.contentRoot,
			localesRoot: workspace.localesRoot,
			locales: ["fr"],
		});
	}
}

function frLocalePath(workspace: Workspace): string {
	return path.join(workspace.localesRoot, "news", "fr.po");
}

function readFrEntries(workspace: Workspace) {
	return PoFile.parse(fs.readFileSync(frLocalePath(workspace), "utf-8")).entries;
}

function entryFor(workspace: Workspace, msgid: string) {
	return readFrEntries(workspace).find((entry) => entry.msgid === msgid);
}

/** How many times the exact migration comment line is on file. */
function migrationCommentCount(workspace: Workspace): number {
	const raw = fs.readFileSync(frLocalePath(workspace), "utf-8");
	return raw.split("\n").filter((line) => line.trim() === MIGRATION_COMMENT).length;
}

// ---------------------------------------------------------------------------
// Group 1 — canonical extraction: blockMsgid (missing-module red, only cause)
// ---------------------------------------------------------------------------

type BlockMsgid = { kind: "markers"; msgid: string } | { kind: "flat"; msgid: string };

let blockMsgid: (node: Paragraph) => BlockMsgid;
let stripTokens: (msgid: string) => string;

/** Parse one Markdown paragraph (single top-level block of the page body). */
function paragraphOf(source: string): Paragraph {
	return markdownProcessor.parse(source).children[0] as Paragraph;
}

// The missing-module imports live INSIDE the extraction suites only: groups 2
// and 3 use existing modules and must stay red on the missing migration
// behavior and atomicity, never on a missing-module import.
async function extractionReady(): Promise<void> {
	const mdastMsgid = (await import("../mdastMsgid.js")) as unknown as {
		blockMsgid: (node: Paragraph) => BlockMsgid;
	};
	const inlineMarkers = (await import("../inlineMarkers.js")) as unknown as {
		stripTokens: (msgid: string) => string;
	};
	blockMsgid = mdastMsgid.blockMsgid;
	stripTokens = inlineMarkers.stripTokens;
}

describe("Phase 2 extraction — blockMsgid markers kind (decision 1)", () => {
	beforeAll(extractionReady);
	it("a *emphasis* paragraph extracts the canonical {em} msgid", () => {
		expect(blockMsgid(paragraphOf("Breaking changes at the *universe* scale."))).toEqual({
			kind: "markers",
			msgid: "Breaking changes at the {em}universe{/em} scale.",
		});
	});

	it("the _ spelling normalizes to the SAME marker key (decision 1)", () => {
		expect(blockMsgid(paragraphOf("Breaking changes at the _universe_ scale."))).toEqual({
			kind: "markers",
			msgid: "Breaking changes at the {em}universe{/em} scale.",
		});
	});

	it("** and __ strong spellings normalize to the canonical {strong} msgid", () => {
		expect(blockMsgid(paragraphOf("Very **bold** text.")).msgid).toBe(
			"Very {strong}bold{/strong} text.",
		);
		expect(blockMsgid(paragraphOf("Go __bold__ now.")).msgid).toBe("Go {strong}bold{/strong} now.");
	});

	it("emphasis around strong extracts nested canonical markers (feature table)", () => {
		expect(blockMsgid(paragraphOf("Ship *fast **furious** speeds*.")).msgid).toBe(
			"Ship {em}fast {strong}furious{/strong} speeds{/em}.",
		);
	});

	it("a plain paragraph carries a markers-kind msgid equal to the flat one", () => {
		// Danny TK-88 §5: plain blocks keep exact hits byte-identically —
		// blockMsgid is the single site, and `markers` msgid === flattened.
		expect(blockMsgid(paragraphOf("Hello world."))).toEqual({
			kind: "markers",
			msgid: "Hello world.",
		});
	});
});

describe("Phase 2 extraction — out-of-scope blocks keep the frozen flat path (decision 2)", () => {
	beforeAll(extractionReady);
	const OUT_OF_SCOPE: readonly { source: string; flat: string }[] = [
		{
			source: "Read the *release notes* on [our blog](https://example.com/blog).",
			flat: "Read the release notes on our blog.",
		},
		{ source: "Ship with the `--flag` set to *true*.", flat: "Ship with the --flag set to true." },
		{
			source: "Ship *fast*, see <https://example.com>.",
			flat: "Ship fast, see https://example.com.",
		},
		{ source: "The *word* is <b>bold</b> in html.", flat: "The word is <b>bold</b> in html." },
		{
			source: "See the *logo* at ![Five logo](https://example.com/logo.png).",
			flat: "See the logo at .",
		},
		// The hard-break flat path is nodeText-frozen: an mdast `break`
		// contributes nothing, so "line" and "second" FUSE (live probe at
		// this HEAD). NOTE flagged for the chain: the frozen @emphasis
		// break scenario (content-translations.feature:613) spells the key
		// with a space — it needs a COL ruling before phase 3, the flat
		// path itself is frozen by §3.2 and is byte-tested here.
		{ source: "First *line*\\\nsecond one.", flat: "First linesecond one." },
	];

	for (const { source, flat } of OUT_OF_SCOPE) {
		it(`the out-of-scope block stays flat, byte-identical to nodeText(block).trim(): ${JSON.stringify(flat)}`, () => {
			const block = paragraphOf(source);
			expect(blockMsgid(block)).toEqual({ kind: "flat", msgid: nodeText(block).trim() });
			expect(blockMsgid(block).msgid).toBe(flat);
		});
	}

	it("a literal {em} spelling in the source stays FLAT kind — the gate is the tag, not the bytes (decision 3)", () => {
		const block = paragraphOf("We write {em}literal{/em} braces.");
		const extracted = blockMsgid(block);
		// The msgid BYTES contain reserved tokens — only the `kind` tag can
		// tell this block from a migrated one; byte-sniffing would mis-tag it.
		expect(extracted.kind).toBe("flat");
		expect(extracted.msgid).toBe("We write {em}literal{/em} braces.");
	});
});

describe("Phase 2 extraction — stripTokens is the total inverse (decision 8)", () => {
	beforeAll(extractionReady);
	const MARKER_SOURCES: readonly { source: string }[] = [
		{ source: "Breaking changes at the *universe* scale." },
		{ source: "Breaking changes at the _universe_ scale." },
		{ source: "Ship *fast **furious** speeds*." },
		{ source: "Hello world." },
	];

	for (const { source } of MARKER_SOURCES) {
		it(`stripTokens(blockMsgid(${JSON.stringify(source)}).msgid) === the flat extraction`, () => {
			const block = paragraphOf(source);
			const extracted = blockMsgid(block);
			expect(extracted.kind).toBe("markers");
			expect(stripTokens(extracted.msgid)).toBe(nodeText(block).trim());
		});
	}
});

// ---------------------------------------------------------------------------
// Group 2 — syncLocaleFile migration: Vitest mirror of the 14 cucumber
// @emphasis cases (Rule "A flattened key of a formatted block migrates to
// emphasis markers without losing its translation").
// ---------------------------------------------------------------------------

describe("Phase 2 migration — extraction records marker msgids (cucumber rows 1-3)", () => {
	it("a *emphasis* paragraph records the marker msgid with an empty msgstr", () => {
		const workspace = makeWorkspace();
		writeNewsPage(workspace, ["Breaking changes at the *universe* scale."]);
		appStarts(workspace);
		const entry = entryFor(workspace, "Breaking changes at the {em}universe{/em} scale.");
		expect(entry, "the marker msgid must be recorded on the fresh file").toBeDefined();
		expect(entry?.msgstr).toBe("");
	});

	it("the _ spelling records the SAME marker msgid", () => {
		const workspace = makeWorkspace();
		writeNewsPage(workspace, ["Breaking changes at the _universe_ scale."]);
		appStarts(workspace);
		const entry = entryFor(workspace, "Breaking changes at the {em}universe{/em} scale.");
		expect(entry, "the marker msgid must be recorded on the fresh file").toBeDefined();
		expect(entry?.msgstr).toBe("");
	});

	it("emphasis around strong records the nested marker msgid", () => {
		const workspace = makeWorkspace();
		writeNewsPage(workspace, ["Ship *fast **furious** speeds*."]);
		appStarts(workspace);
		const entry = entryFor(workspace, "Ship {em}fast {strong}furious{/strong} speeds{/em}.");
		expect(entry, "the nested marker msgid must be recorded on the fresh file").toBeDefined();
		expect(entry?.msgstr).toBe("");
	});
});

describe("Phase 2 migration — the legacy translation is carried over (cucumber row 4)", () => {
	it("a hand-typed msgstr under the flattened key is copied to the marker key with the comment once", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [
			{
				msgid: "Breaking changes at the universe scale.",
				msgstr: "Des changements majeurs dans l'univers.",
			},
		]);
		writeNewsPage(workspace, ["Breaking changes at the *universe* scale."]);
		appStarts(workspace);

		const migrated = entryFor(workspace, "Breaking changes at the {em}universe{/em} scale.");
		expect(migrated, "the marker msgid must be recorded after the start").toBeDefined();
		expect(migrated?.msgstr).toBe("Des changements majeurs dans l'univers.");
		expect(
			(migrated?.comments ?? []).filter((line) => line.trim() === MIGRATION_COMMENT).length,
			"the migration comment must be attached exactly once",
		).toBe(1);
		expect(
			entryFor(workspace, "Breaking changes at the universe scale."),
			"the flat key is replaced",
		).toBeUndefined();
	});
});

describe("Phase 2 migration — double start never migrates twice (cucumber row 5)", () => {
	it("the file is byte-identical after a second start and the comment stays exactly once", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [
			{
				msgid: "Breaking changes at the universe scale.",
				msgstr: "Des changements majeurs dans l'univers.",
			},
		]);
		writeNewsPage(workspace, ["Breaking changes at the *universe* scale."]);
		appStarts(workspace, 1);
		const afterFirst = fs.readFileSync(frLocalePath(workspace), "utf-8");
		appStarts(workspace, 1);
		const afterSecond = fs.readFileSync(frLocalePath(workspace), "utf-8");

		expect(afterSecond, "the post-migration file must contain the marker entry once").toContain(
			"Breaking changes at the {em}universe{/em} scale.",
		);
		expect(afterSecond, "the second start must change the file nothing").toBe(afterFirst);
		expect(migrationCommentCount(workspace), "the comment must appear exactly once").toBe(1);
	});
});

describe("Phase 2 migration — collisions copy, never consume (cucumber row 6)", () => {
	it("the plain key keeps its msgstr by exact match and the marker twin gets a copy plus the comment", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [{ msgid: "Hello world.", msgstr: "Bonjour le monde." }]);
		writeNewsPage(workspace, ["Hello world.", "Hello *world*."]);
		appStarts(workspace);

		const plain = entryFor(workspace, "Hello world.");
		expect(plain, "the plain entry survives by exact match").toBeDefined();
		expect(plain?.msgstr).toBe("Bonjour le monde.");
		const marker = entryFor(workspace, "Hello {em}world{/em}.");
		expect(marker, "the marker key must be recorded as a derived copy").toBeDefined();
		expect(marker?.msgstr).toBe("Bonjour le monde.");
		expect(
			(marker?.comments ?? []).filter((line) => line.trim() === MIGRATION_COMMENT).length,
			"the derived copy carries the migration comment exactly once",
		).toBe(1);
	});
});

describe("Phase 2 migration — spelling changes keep the canonical key (cucumber row 7)", () => {
	it("a _-spelled source re-hits the existing marker entry, msgstr kept, no migration comment", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [
			{
				msgid: "Breaking changes at the {em}universe{/em} scale.",
				msgstr: "Des changements majeurs dans l'univers.",
			},
		]);
		writeNewsPage(workspace, ["Breaking changes at the _universe_ scale."]);
		appStarts(workspace);

		const kept = entryFor(workspace, "Breaking changes at the {em}universe{/em} scale.");
		expect(kept, "the canonical marker key must survive the spelling change").toBeDefined();
		expect(kept?.msgstr).toBe("Des changements majeurs dans l'univers.");
		expect(
			entryFor(workspace, "Breaking changes at the universe scale."),
			"no flat key is ever born",
		).toBeUndefined();
		expect(
			migrationCommentCount(workspace),
			"re-hitting an existing marker key is not a migration",
		).toBe(0);
	});
});

describe("Phase 2 migration — the logged asymmetry (§3.9, cucumber row 8 — green pin)", () => {
	it("removing the emphasis from the source orphans the marker entry, translation included", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [{ msgid: "Hello {em}world{/em}.", msgstr: "Bonjour le monde." }]);
		writeNewsPage(workspace, ["Hello world."]);
		appStarts(workspace);

		expect(entryFor(workspace, "Hello world."), "the flat key is recorded").toBeDefined();
		expect(
			entryFor(workspace, "Hello {em}world{/em}."),
			"the orphaned marker entry is dropped",
		).toBeUndefined();
		const raw = fs.readFileSync(frLocalePath(workspace), "utf-8");
		expect(raw).not.toContain("Bonjour le monde.");
	});
});

describe("Phase 2 migration — out-of-scope blocks stay byte-untouched (cucumber rows 9-13 — green pins)", () => {
	const OUT_OF_SCOPE_ROWS: readonly {
		source: string;
		flat: string;
		marked: string;
		msgstr: string;
	}[] = [
		{
			source: "Read the *release notes* on [our blog](https://example.com/blog).",
			flat: "Read the release notes on our blog.",
			marked: "Read the {em}release notes{/em} on [our blog](https://example.com/blog).",
			msgstr: "Lisez les notes de version sur notre blog.",
		},
		{
			source: "Ship with the `--flag` set to *true*.",
			flat: "Ship with the --flag set to true.",
			marked: "Ship with the `--flag` set to {em}true{/em}.",
			msgstr: "Expédiez avec l'option --flag réglée sur true.",
		},
		{
			source: "Ship *fast*, see <https://example.com>.",
			flat: "Ship fast, see https://example.com.",
			marked: "Ship {em}fast{/em}, see <https://example.com>.",
			msgstr: "Expédiez vite, consultez https://example.com.",
		},
		{
			source: "The *word* is <b>bold</b> in html.",
			flat: "The word is <b>bold</b> in html.",
			marked: "The {em}word{/em} is <b>bold</b> in html.",
			msgstr: "Le mot est en gras en html.",
		},
		{
			source: "See the *logo* at ![Five logo](https://example.com/logo.png).",
			flat: "See the logo at .",
			marked: "See the {em}logo{/em} at ![Five logo](https://example.com/logo.png).",
			msgstr: "Voyez le logo Five ici.",
		},
	];

	for (const { source, flat, marked, msgstr } of OUT_OF_SCOPE_ROWS) {
		it(`the out-of-scope entry "${flat}" is kept, never migrated`, () => {
			const workspace = makeWorkspace();
			seedFrLocaleFile(workspace, [{ msgid: flat, msgstr }]);
			writeNewsPage(workspace, [source]);
			appStarts(workspace);

			const kept = entryFor(workspace, flat);
			expect(kept, "the flattened entry must survive untouched").toBeDefined();
			expect(kept?.msgstr).toBe(msgstr);
			expect(entryFor(workspace, marked), "no marker key is ever recorded").toBeUndefined();
			expect(migrationCommentCount(workspace)).toBe(0);
		});
	}
});

describe("Phase 2 migration — the literal-braces block is never migrated (cucumber row 14 — green pin)", () => {
	it("a source spelling {em} literally keeps its flat entry and its msgstr, with no comment", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [
			{
				msgid: "We write {em}literal{/em} braces.",
				msgstr: "Nous écrivons des accolades littérales.",
			},
		]);
		writeNewsPage(workspace, ["We write {em}literal{/em} braces."]);
		appStarts(workspace);

		const kept = entryFor(workspace, "We write {em}literal{/em} braces.");
		expect(kept, "the literal-brace flat entry must survive untouched").toBeDefined();
		expect(kept?.msgstr).toBe("Nous écrivons des accolades littérales.");
		expect(migrationCommentCount(workspace)).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// Group 3 — §5 operational requirement: the .po rewrite is atomic
// (write-temp-then-rename), never a truncate-in-place of the CEO's file.
// ---------------------------------------------------------------------------

describe("Phase 2 atomicity — the locale file is rewritten through a temp file + rename (§5)", () => {
	it("a rewritten locale file is delivered by rename, never written in place", () => {
		const workspace = makeWorkspace();
		seedFrLocaleFile(workspace, [{ msgid: "A heading", msgstr: "Un titre" }]);
		writeNewsPage(workspace, ["A heading", "A second heading"]);

		const target = frLocalePath(workspace);
		const writeSpy = vi.spyOn(fs, "writeFileSync");
		const renameSpy = vi.spyOn(fs, "renameSync");
		try {
			appStarts(workspace);
		} finally {
			const writes = writeSpy.mock.calls.map((call) => path.resolve(String(call[0])));
			const renames = renameSpy.mock.calls.map((call) => path.resolve(String(call[1])));
			writeSpy.mockRestore();
			renameSpy.mockRestore();

			// Precondition first: the pass really wrote in this locales tree —
			// so an uninstrumented fs can never fake the atomicity evidence.
			expect(
				writes.some((file) => file.startsWith(path.resolve(workspace.localesRoot))),
				"the maintenance pass must rewrite the out-of-step locale file",
			).toBe(true);
			expect(
				writes.filter((file) => file === target),
				"phase 2 §5: the live locale file must never be written (truncated) in place",
			).toEqual([]);
			expect(
				renames,
				"phase 2 §5: the rewritten file must be delivered by a rename onto its path",
			).toContain(target);
		}

		const kept = entryFor(workspace, "A heading");
		expect(kept?.msgstr, "the rewrite keeps the hand-typed msgstr").toBe("Un titre");
	});
});
