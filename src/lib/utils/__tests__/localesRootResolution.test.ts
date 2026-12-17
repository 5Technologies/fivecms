/**
 * TK-97 ops prerequisite: the configurable runtime data root.
 *
 * `localesRoot()` (src/lib/utils/contentTranslations.ts) is the single
 * locales-tree seam of the runtime: startup maintenance, translated reads
 * and editing writes all resolve through it. The obligations pinned here:
 * - unset or blank variable -> the historical derivation
 *   `<content root>/../locales`, byte-identical, zero observable change;
 * - `FIVECMS_LOCALES_ROOT` set -> that root is respected verbatim (absolute)
 *   or resolved against the working directory (relative).
 * Design and persistence convention: TK-97 doc "danny-data-root-dry-run".
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getContentsClass } from "../getContents.js";
import { localesRoot } from "../contentTranslations.js";

const saved = process.env.FIVECMS_LOCALES_ROOT;

/** The default resolution, restated here independently of the seam itself. */
function defaultLocalesRoot(): string {
	return path.resolve(getContentsClass.CONTENT_PATH, "..", "locales");
}

describe("localesRoot: the FIVECMS_LOCALES_ROOT data-root seam", () => {
	afterEach(() => {
		if (saved === undefined) delete process.env.FIVECMS_LOCALES_ROOT;
		else process.env.FIVECMS_LOCALES_ROOT = saved;
	});

	it("unset: derives <content root>/../locales, the historical resolution", () => {
		delete process.env.FIVECMS_LOCALES_ROOT;
		expect(localesRoot()).toBe(defaultLocalesRoot());
	});

	it("blank: treated as unset, the default resolution is kept", () => {
		process.env.FIVECMS_LOCALES_ROOT = "   ";
		expect(localesRoot()).toBe(defaultLocalesRoot());
	});

	it("set to an absolute path: that root is used verbatim", () => {
		const configured = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-locales-root-"));
		try {
			process.env.FIVECMS_LOCALES_ROOT = configured;
			expect(localesRoot()).toBe(configured);
		} finally {
			fs.rmSync(configured, { recursive: true, force: true });
		}
	});

	it("set to a relative path: resolved against the working directory", () => {
		process.env.FIVECMS_LOCALES_ROOT = path.join("tmp", "configured-locales");
		expect(localesRoot()).toBe(path.resolve(process.cwd(), path.join("tmp", "configured-locales")));
	});
});
