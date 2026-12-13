/**
 * Unit coverage of the `loadCatalog` defensive fallbacks of
 * contentTranslations.ts (slice 3 delivery note: "coverage report for
 * contentTranslations.ts with the delivery", TK-73 frozen contract, item 4).
 *
 * The feature makes no locale file a precondition of a successful read: every
 * unusable file state — missing, not a regular file, or unreadable between the
 * stat and the read — must yield the empty catalog (the source text is
 * served), never an error. These are the IO branches the integration suites
 * cannot reach without fault injection, so they are pinned here at the unit
 * seam. Locale files follow the maintenance layout <localesRoot>/<pageKey>/
 * <locale>.po (localeFilePath).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getContentsClass } from "../getContents.js";
import { loadCatalog } from "../contentTranslations.js";

const tempRoots: string[] = [];

/** A throwaway content/locales pair, CONTENT_PATH rewired at the fixture. */
function makeWorkspace(): string {
	const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-catalog-")));
	tempRoots.push(root);
	const contentRoot = path.join(root, "content");
	const localesRoot = path.join(root, "locales");
	fs.mkdirSync(contentRoot, { recursive: true });
	fs.mkdirSync(localesRoot, { recursive: true });
	vi.spyOn(getContentsClass, "CONTENT_PATH", "get").mockReturnValue(contentRoot);
	return localesRoot;
}

afterEach(() => {
	vi.restoreAllMocks();
	for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("loadCatalog — an unusable locale file is an empty catalog", () => {
	it("a page with no locale file serves no translation", () => {
		makeWorkspace();
		expect(loadCatalog("absent-page", "fr")).toEqual(new Map());
	});

	it("a locale path that is not a regular file serves no translation", () => {
		const localesRoot = makeWorkspace();
		// A directory standing where fr.po should be: stat succeeds, isFile fails.
		fs.mkdirSync(path.join(localesRoot, "not-a-file", "fr.po"), { recursive: true });
		expect(loadCatalog("not-a-file", "fr")).toEqual(new Map());
	});

	it("a locale file that cannot be read serves no translation", () => {
		const localesRoot = makeWorkspace();
		const file = path.join(localesRoot, "race", "fr.po");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, 'msgid "Fast"\nmsgstr "Rapide"\n', "utf-8");
		// The stat passes, the read fails (the race the catch exists for).
		vi.spyOn(fs, "readFileSync").mockImplementation(() => {
			throw Object.assign(new Error("EACCES"), { code: "EACCES" });
		});
		expect(loadCatalog("race", "fr")).toEqual(new Map());
	});
});

describe("loadCatalog — the stat-validated memoization stays live", () => {
	it("an unchanged file serves the cached catalog, a rewritten file a fresh one", () => {
		const localesRoot = makeWorkspace();
		const file = path.join(localesRoot, "live", "fr.po");
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, 'msgid "Fast"\nmsgstr "Rapide"\n', "utf-8");

		expect(loadCatalog("live", "fr")).toEqual(new Map([["Fast", "Rapide"]]));
		expect(loadCatalog("live", "fr"), "unchanged stat serves the memoized catalog").toEqual(
			new Map([["Fast", "Rapide"]]),
		);

		fs.writeFileSync(file, 'msgid "Fast"\nmsgstr "Vif"\n', "utf-8");
		// mtimeMs can land in the same millisecond: push the stat key forward.
		const stat = fs.statSync(file);
		fs.utimesSync(file, new Date(stat.atimeMs), new Date(stat.mtimeMs + 5000));

		expect(loadCatalog("live", "fr")).toEqual(new Map([["Fast", "Vif"]]));
	});
});
