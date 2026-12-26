/**
 * cucumber-js step definitions for features/markers-guard.feature (TK-109,
 * mini-chain "msgstr raw-asterisk startup warning", step 1: the executable
 * specification of the startup warning for msgstrs hand-typed with markdown
 * emphasis instead of {em}/{strong} tokens).
 *
 * Frozen contract honored: TK-85 "roundtable-synthesis" §3.1 (a zero-pair
 * msgstr is valid), §5 (startup observability: quiet lines at startup, never
 * per request), §9.2 (anti-injection guard, literal raw markdown) and the
 * CEO decision card a2e5b06d of 2026-12-22 (an additive warning line naming
 * the locale file and the msgid, once per flagged entry, zero other behavior
 * change, startup never broken).
 *
 * Seams — the same surface as the frozen maintenance suites (COL ruling n°3
 * on TK-90/91: "the app starts" IS the startup maintenance pass for BDD):
 * - "the app starts" runs the real runStartupLocaleMaintenance over a
 *   throwaway content + locales fixture, injecting logStartup as the sink —
 *   the same sink src/index.ts uses, so the warning needs no console patch
 *   to be observable;
 * - every .po assertion round-trips the repo's own PoFile codec, never a
 *   raw-file substring scan;
 * - a warning is identified by naming a msgid recorded in the scenario (and,
 *   where the scenario says so, its locale file basename): the exact wording
 *   of the line is a step-0 question, deliberately not pinned.
 *
 * Expected state against staging 3e913c0: EVERY scenario is RED by design.
 * The capability does not exist, so each "the app starts" run ends with the
 * capability probe below throwing a descriptive error after having run the
 * real pass — red on the missing capability, never on the harness, and every
 * step stays defined. The probe follows the repo's established capability-
 * flag idiom (LOCALE_MAINTENANCE_DRY_RUN_SUPPORTED, TK-97); the proposed
 * export name is LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED — Danny
 * confirms or renames it at step 0.
 *
 * Lock-guard policy: this file is NEW; no locked file (the five @coherence
 * blocks, the two @emphasis .feature files, both frozen step files,
 * cucumber.json) is touched, and the profile lives in the separate
 * cucumber.markers-guard.json (O3: profiles never share a process).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { After, Before, Given, Then, When } from "@cucumber/cucumber";
import * as maintenance from "../../src/lib/utils/maintainLocaleFiles.js";
import { runStartupLocaleMaintenance } from "../../src/lib/utils/startupLocaleMaintenance.js";
import { configuredLocales } from "../../src/lib/utils/configuredLocales.js";
import { PoFile } from "../../src/lib/utils/poFile.js";

// The locale configuration seam (FIVECMS_LOCALES, configuredLocales.ts):
// en + fr is enough for this feature and independent of the other profiles,
// which never share this process (rule O3).
process.env.FIVECMS_LOCALES = "en,fr";

/** Capability flag Danny's implementation must export (step 0 confirms the name). */
const GUARD_CAPABILITY = "LOCALE_MAINTENANCE_RAW_ASTERISK_WARNING_SUPPORTED";

/** Throws unless the maintenance module advertises the raw-asterisk guard. */
function requireGuardCapability(): void {
	const armed = (maintenance as unknown as Record<string, unknown>)[GUARD_CAPABILITY] === true;
	if (!armed) {
		throw new Error(
			`capability absent: the startup maintenance pass does not yet warn about ` +
				`emphasis-shaped raw asterisks in msgstrs (mini-chain msgstr guard, TK-109 chain: ` +
				`step 0 freezes the detection rule, then the pass exports ` +
				`${GUARD_CAPABILITY} = true and emits one warning line per flagged entry).`,
		);
	}
}

// ---------------------------------------------------------------------------
// Fixture seam: one throwaway app workspace per scenario
// ---------------------------------------------------------------------------

type Fixture = {
	root: string;
	contentRoot: string;
	localesRoot: string;
	/** Startup log lines captured from the most recent pass run. */
	startupLog: string[];
	/** Warning lines (naming recorded msgids) of the last run, in log order. */
	lastWarnings: string[];
	/** Warning lines of the run before that, in log order (two-run determinism). */
	previousWarnings: string[] | null;
	/** msgid -> locale file basename, for every entry a Given step recorded. */
	recorded: Map<string, string>;
	/** The (page, locale) target of the most recent locale-file Given. */
	lastTarget: { pageName: string; locale: string } | null;
};

let fixture: Fixture | null = null;

function activeFixture(): Fixture {
	if (fixture === null) {
		throw new Error("No scenario fixture is active.");
	}
	return fixture;
}

Before(() => {
	const root = fs.realpathSync(
		fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-bdd-markers-guard-")),
	);
	fixture = {
		root,
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
		startupLog: [],
		lastWarnings: [],
		previousWarnings: null,
		recorded: new Map(),
		lastTarget: null,
	};
	fs.mkdirSync(fixture.contentRoot, { recursive: true });
	fs.mkdirSync(fixture.localesRoot, { recursive: true });
});

After(() => {
	if (fixture !== null) {
		fs.rmSync(fixture.root, { recursive: true, force: true });
	}
	fixture = null;
});

/** Writes the fixture page: frontmatter plus the given body (emphasis as authored). */
function writePageFile(pageName: string, body: string): void {
	const active = activeFixture();
	const file = path.join(active.contentRoot, pageName, "page.md");
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const title = pageName.charAt(0).toUpperCase() + pageName.slice(1);
	const markdown = `---\ntitle: ${title}\ndescription: The ${pageName} page.\n---\n\n${body.trim()}\n`;
	fs.writeFileSync(file, markdown, "utf-8");
}

function localeFile(pageName: string, locale: string): string {
	return path.join(activeFixture().localesRoot, pageName, `${locale}.po`);
}

/** Appends one entry to the page's locale file, through the repo's PoFile codec. */
function recordEntry(pageName: string, locale: string, msgid: string, msgstr: string): void {
	const file = localeFile(pageName, locale);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const catalog = fs.existsSync(file)
		? PoFile.parse(fs.readFileSync(file, "utf-8"))
		: { headerComments: [], entries: [] };
	catalog.entries.push({ msgid, msgstr });
	fs.writeFileSync(file, PoFile.serialize(catalog), "utf-8");
	activeFixture().recorded.set(msgid, `${locale}.po`);
	activeFixture().lastTarget = { pageName, locale };
}

// ---------------------------------------------------------------------------
// The startup seam
// ---------------------------------------------------------------------------

/** Startup log lines that name one of the msgids recorded by a Given step. */
function warningsNamingEntries(log: string[]): string[] {
	const active = activeFixture();
	return log.filter((line) => {
		for (const msgid of active.recorded.keys()) {
			if (line.includes(msgid)) return true;
		}
		return false;
	});
}

/**
 * One app start: the real startup maintenance pass over the fixture, with the
 * startup log captured through the injected logStartup sink. Then the guard
 * capability is probed — absent today, this is what keeps every scenario RED.
 */
function runStartupOnce(): void {
	const active = activeFixture();
	const log: string[] = [];
	runStartupLocaleMaintenance({
		contentRoot: active.contentRoot,
		localesRoot: active.localesRoot,
		locales: configuredLocales(),
		logStartup: (message: string) => {
			log.push(message);
		},
	});
	active.startupLog = log;
	active.previousWarnings = active.lastWarnings;
	active.lastWarnings = warningsNamingEntries(log);
	requireGuardCapability();
}

// ---------------------------------------------------------------------------
// Given steps
// ---------------------------------------------------------------------------

Given(/^the "([^"]+)" page presents the paragraph "([^"]+)"$/, (pageName: string, para: string) => {
	writePageFile(pageName, para);
});

Given(
	/^the "([^"]+)" page presents the paragraphs "([^"]+)" and "([^"]+)"$/,
	(pageName: string, first: string, second: string) => {
		writePageFile(pageName, `${first}\n\n${second}`);
	},
);

Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" already records the translation "([^"]+)" for the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		recordEntry(pageName, locale, msgid, msgstr);
	},
);

Given(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" already records an empty translation for the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgid: string) => {
		recordEntry(pageName, locale, msgid, "");
	},
);

Given(
	/^the same locale file already records the translation "([^"]+)" for the msgid "([^"]+)"$/,
	(msgstr: string, msgid: string) => {
		const target = activeFixture().lastTarget;
		if (target === null) {
			throw new Error("No previous locale file target: seed one entry first.");
		}
		recordEntry(target.pageName, target.locale, msgid, msgstr);
	},
);

Given(/^the app already started once$/, () => {
	runStartupOnce();
});

// ---------------------------------------------------------------------------
// When steps
// ---------------------------------------------------------------------------

When(/^the app starts$/, () => {
	runStartupOnce();
});

// ---------------------------------------------------------------------------
// Then steps
// ---------------------------------------------------------------------------

/** Warning lines naming the given msgid, checked to name its locale file too. */
function expectOneWarning(msgid: string): string {
	const active = activeFixture();
	const lines = active.startupLog.filter((line) => line.includes(msgid));
	if (lines.length !== 1) {
		throw new Error(
			`expected exactly one startup warning naming "${msgid}", got ${lines.length}: ` +
				`${JSON.stringify(lines)}`,
		);
	}
	const line = lines[0] ?? "";
	const fileBasename = active.recorded.get(msgid);
	if (fileBasename !== undefined && !line.includes(fileBasename)) {
		throw new Error(
			`the warning for "${msgid}" must name its locale file (a mention of ` +
				`"${fileBasename}"), got: ${line}`,
		);
	}
	return line;
}

Then(
	/^the startup log holds exactly one warning about the entry "([^"]+)", naming its locale file$/,
	(msgid: string) => {
		expectOneWarning(msgid);
	},
);

Then(/^the startup log holds exactly one warning about the entry "([^"]+)"$/, (msgid: string) => {
	expectOneWarning(msgid);
});

Then(/^the startup log holds no warning about the entry "([^"]+)"$/, (msgid: string) => {
	const active = activeFixture();
	const lines = active.startupLog.filter((line) => line.includes(msgid));
	if (lines.length !== 0) {
		throw new Error(
			`expected no startup warning naming "${msgid}", got ${lines.length}: ` +
				`${JSON.stringify(lines)}`,
		);
	}
});

Then(/^the startup log holds no warning about any other recorded entry$/, () => {
	const active = activeFixture();
	const warned = warningsNamingEntries(active.startupLog);
	const named = new Set<string>();
	for (const line of warned) {
		for (const msgid of active.recorded.keys()) {
			if (line.includes(msgid)) named.add(msgid);
		}
	}
	for (const msgid of active.recorded.keys()) {
		const count = warned.filter((line) => line.includes(msgid)).length;
		if (count > 1) {
			throw new Error(
				`entry "${msgid}" earned ${count} warning lines; at most one per entry is allowed, ` +
					`and only the entries already asserted as flagged may warn at all`,
			);
		}
		if (!named.has(msgid)) continue;
		if (count !== 1) {
			throw new Error(`entry "${msgid}" warned ${count} times`);
		}
	}
});

Then(
	/^the startup log repeats exactly the warning lines of the previous start, in the same order$/,
	() => {
		const active = activeFixture();
		const previous = active.previousWarnings;
		const last = active.lastWarnings;
		if (previous === null) {
			throw new Error("the scenario must run the startup pass at least twice");
		}
		const same =
			previous.length === last.length &&
			previous.every((line, index) => line === last[index]);
		if (!same || last.length !== 2) {
			throw new Error(
				`two flagged entries must earn two identical, identically ordered warning lines ` +
					`across starts; previous=${JSON.stringify(previous)} last=${JSON.stringify(last)}`,
			);
		}
	},
);

Then(/^the app reports no maintenance failure$/, () => {
	const failures = activeFixture().startupLog.filter((line) =>
		/could not be maintained/i.test(line),
	);
	if (failures.length !== 0) {
		throw new Error(`the startup pass must never fail; got: ${JSON.stringify(failures)}`);
	}
});

Then(
	/^the locale file of the "([^"]+)" page for the locale "([^"]+)" still records the translation "([^"]+)" for the msgid "([^"]+)"$/,
	(pageName: string, locale: string, msgstr: string, msgid: string) => {
		const file = localeFile(pageName, locale);
		if (!fs.existsSync(file)) {
			throw new Error(`the locale file ${file} no longer exists after the pass.`);
		}
		const catalog = PoFile.parse(fs.readFileSync(file, "utf-8"));
		const entry = catalog.entries.find((candidate) => candidate.msgid === msgid);
		if (entry === undefined) {
			throw new Error(`no entry for msgid "${msgid}" in ${file} after the pass.`);
		}
		if (entry.msgstr !== msgstr) {
			throw new Error(
				`msgstr for "${msgid}" changed: expected ${JSON.stringify(msgstr)}, ` +
					`got ${JSON.stringify(entry.msgstr)}`,
			);
		}
	},
);
