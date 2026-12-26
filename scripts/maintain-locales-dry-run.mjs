#!/usr/bin/env node
/**
 * Locale maintenance dry-run CLI (TK-97 ops prerequisite, chain contract
 * "roundtable-synthesis" §5): reports what the startup maintenance pass WOULD
 * do to a COPY of the deployment locales tree, writing nothing.
 *
 * Usage (run on a COPY, never on the live tree):
 *   FIVECMS_LOCALES=en,fr \
 *     node scripts/maintain-locales-dry-run.mjs --locales <copy locales root> --content <copy content root>
 * Exit 0 even when entries would be dropped; exit 1 on usage or I/O errors.
 * The decision logic lives in src/lib/utils/maintainLocaleFiles.ts behind its
 * `dryRun` option (DRY: never fork maintenance here; phase 2's msgid
 * migration plugs into that same seam). Runs against a built checkout
 * (`npm run build`, dist/) or a source checkout with `node --import tsx`.
 */
import process from "node:process";

const USAGE =
	"usage: node scripts/maintain-locales-dry-run.mjs --locales <locales-root> --content <content-root> (locale codes from FIVECMS_LOCALES)";

/** Fails with the message on stderr; usage mistakes never write anything. */
function fail(message) {
	console.error(message);
	process.exit(1);
}

/** Reads the two required `--flag <value>` pairs; anything else is a usage error. */
function parseRoots(argv) {
	const roots = { locales: undefined, content: undefined };
	for (let index = 0; index < argv.length; index += 2) {
		const flag = argv[index];
		if (flag !== "--locales" && flag !== "--content") fail(`${USAGE}\nunknown argument: ${flag}`);
		const value = argv[index + 1];
		if (value === undefined || value.startsWith("--")) fail(`${USAGE}\nmissing value for ${flag}`);
		roots[flag.slice(2)] = value;
	}
	if (roots.locales === undefined || roots.content === undefined) fail(USAGE);
	return roots;
}

/**
 * Resolves the runtime maintenance module, preferring the built tree (the
 * deployment case) and falling back to src (dev, `--import tsx`). The
 * feature flag guard is deliberate: a module from an older build would
 * silently IGNORE `dryRun` and write - a dry run must never betray its name.
 */
async function loadMaintenance() {
	for (const base of ["../dist/lib/utils/", "../src/lib/utils/"]) {
		try {
			const maintenance = await import(`${base}maintainLocaleFiles.js`);
			if (maintenance.LOCALE_MAINTENANCE_DRY_RUN_SUPPORTED !== true) continue;
			const { configuredLocales } = await import(`${base}configuredLocales.js`);
			return {
				maintainLocaleFiles: maintenance.maintainLocaleFiles,
				configuredLocales,
				formatRawAsteriskWarningLine: maintenance.formatRawAsteriskWarningLine,
			};
		} catch {
			// Candidate absent (no dist) or unresolvable (src needs tsx): try the next.
		}
	}
	fail(
		"no dry-run-capable maintenance module found: run `npm run build` first, or use `node --import tsx` in development",
	);
}

const { locales, content } = parseRoots(process.argv.slice(2));
const { maintainLocaleFiles, configuredLocales, formatRawAsteriskWarningLine } =
	await loadMaintenance();

let report;
try {
	report = maintainLocaleFiles({
		contentRoot: content,
		localesRoot: locales,
		locales: configuredLocales(),
		dryRun: true,
	});
} catch (error) {
	fail(error instanceof Error ? error.message : String(error));
}

for (const file of report.files) {
	console.log(`${file.file} [${file.status}]`);
	for (const warning of file.warnings) {
		console.log(formatRawAsteriskWarningLine(file.file, warning.msgid));
	}
	for (const migration of file.migrated) {
		console.log(
			`  migrate "${migration.from}" -> "${migration.to}" (msgstr copied; comment "# msgid updated automatically: emphasis markers added")`,
		);
	}
	for (const msgid of file.dropped) console.log(`  drop "${msgid}"`);
	for (const msgid of file.added) console.log(`  add "${msgid}"`);
	for (const msgid of file.kept) console.log(`  keep "${msgid}"`);
}
console.log(`migrated ${report.migratedCount} across ${report.migratedFileCount} file(s)`);
console.log(`would-drop ${report.droppedCount}`);
