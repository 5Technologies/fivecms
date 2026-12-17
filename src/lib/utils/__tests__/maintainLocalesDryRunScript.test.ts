/**
 * TK-97 ops prerequisite: the CLI contract of scripts/maintain-locales-dry-run.mjs
 * (chain contract "roundtable-synthesis" §5, design doc "danny-data-root-dry-run").
 *
 * The script is the ops seam for the pre-phase-2 dry run over a COPY of the
 * deployment locales tree. Pinned here:
 * - the exact invocation `node scripts/maintain-locales-dry-run.mjs --locales
 *   <copy> --content <copy>` reports per-file decisions and the final
 *   counters, exits 0 even with would-drop entries, and writes nothing at
 *   all (whole-tree sha256 identical before and after);
 * - an unusable root or a usage error exits 1 without writing.
 *
 * Launched with `node --import tsx` exactly like the BDD runner; the script
 * itself falls back to `src/` when no built `dist/` carries the dry-run
 * feature flag, so the repo's build state never changes what is tested.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const repoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");
const script = path.join(repoRoot, "scripts", "maintain-locales-dry-run.mjs");

const tempRoots: string[] = [];

function makeWorkspace(): { contentRoot: string; localesRoot: string } {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-dry-run-cli-"));
	const workspace = {
		contentRoot: path.join(root, "content"),
		localesRoot: path.join(root, "locales"),
	};
	fs.mkdirSync(workspace.contentRoot);
	fs.mkdirSync(workspace.localesRoot);
	tempRoots.push(root);
	return workspace;
}

function writePage(contentRoot: string, pageDir: string, strings: string[]): void {
	const dir = pageDir === "" ? contentRoot : path.join(contentRoot, pageDir);
	fs.mkdirSync(dir, { recursive: true });
	const body = strings.map((text) => `# ${text}\n`).join("\n");
	fs.writeFileSync(
		path.join(dir, "page.md"),
		`---\ntitle: ${pageDir === "" ? "Home" : pageDir}\n---\n\n${body}`,
		"utf-8",
	);
}

function writeLocaleRaw(file: string, raw: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, raw, "utf-8");
}

/** sha256 over directory layout + every file's path and raw bytes. */
function treeHash(root: string): string {
	const hash = createHash("sha256");
	const walk = (dir: string): void => {
		const entries = fs
			.readdirSync(dir, { withFileTypes: true })
			.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of entries) {
			const absolute = path.join(dir, entry.name);
			const relative = path.relative(root, absolute);
			if (entry.isDirectory()) {
				hash.update(`D ${relative}\n`);
				walk(absolute);
			} else {
				hash.update(
					`F ${relative} ${createHash("sha256").update(fs.readFileSync(absolute)).digest("hex")}\n`,
				);
			}
		}
	};
	walk(root);
	return hash.digest("hex");
}

/** Runs the CLI exactly as ops will; returns stdout. Throws on non-zero exit. */
function runCli(args: string[], localesEnv = "en,fr"): string {
	return execFileSync(process.execPath, ["--import", "tsx", script, ...args], {
		cwd: repoRoot,
		encoding: "utf-8",
		env: { ...process.env, FIVECMS_LOCALES: localesEnv },
	});
}

/** Runs the CLI expecting a non-zero exit; returns { status, stderr }. */
function runCliExpectingFailure(args: string[]): { status: number; stderr: string } {
	try {
		const stdout = runCli(args);
		throw new Error(`expected a non-zero exit, got success with output:\n${stdout}`);
	} catch (error) {
		const failure = error as { status?: number; stderr?: string };
		expect(failure.status, "non-zero exit status").toBe(1);
		return { status: failure.status ?? 0, stderr: failure.stderr ?? "" };
	}
}

describe("maintain-locales dry-run CLI", () => {
	it("reports every decision and the counters, exits 0 with drops, writes nothing", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", ["Welcome home"]);
		writePage(workspace.contentRoot, "about", ["Our Mission", "Our Vision"]);
		writePage(workspace.contentRoot, "team", ["The Team"]);
		writeLocaleRaw(
			path.join(workspace.localesRoot, "about", "fr.po"),
			[
				'msgid ""',
				'msgstr ""',
				"",
				'msgid "Our Mission"',
				'msgstr "Notre mission"',
				"",
				'msgid "Our History"',
				'msgstr "Notre histoire"',
				"",
			].join("\n"),
		);

		const localesBefore = treeHash(workspace.localesRoot);

		const stdout = runCli(["--locales", workspace.localesRoot, "--content", workspace.contentRoot]);

		// The non-writing proof at the CLI level (exit 0 proven by no throw).
		expect(treeHash(workspace.localesRoot)).toBe(localesBefore);
		expect(fs.existsSync(path.join(workspace.localesRoot, "team"))).toBe(false);

		// Per-file decisions and the exact final counters of the contract.
		expect(stdout).toContain(`[created]`);
		expect(stdout).toContain(`drop "Our History"`);
		expect(stdout).toContain(`add "Our Vision"`);
		expect(stdout).toContain(`keep "Our Mission"`);
		expect(stdout).toContain("migrated 0 across 0 file(s)");
		expect(stdout).toContain("would-drop 1");
	});

	it("an unusable locales root exits 1 without writing anything", () => {
		const workspace = makeWorkspace();
		writePage(workspace.contentRoot, "", ["Welcome home"]);
		const missing = path.join(workspace.localesRoot, "no-such-root");

		const localesBefore = treeHash(workspace.localesRoot);
		const { stderr } = runCliExpectingFailure([
			"--locales",
			missing,
			"--content",
			workspace.contentRoot,
		]);

		expect(stderr).toContain(missing);
		expect(treeHash(workspace.localesRoot)).toBe(localesBefore);
	});

	it("a missing --content argument is a usage error, exit 1", () => {
		const workspace = makeWorkspace();
		const { stderr } = runCliExpectingFailure(["--locales", workspace.localesRoot]);
		expect(stderr).toContain("usage: node scripts/maintain-locales-dry-run.mjs");
	});
});

afterAll(() => {
	for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});
