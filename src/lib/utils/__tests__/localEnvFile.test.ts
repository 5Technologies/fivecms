import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLocalEnvFile } from "../localEnvFile.js";

/**
 * Unit tests for the local .env loader (TK-72): the startup seam that lets
 * FIVECMS_LOCALES / FIVECMS_EDITING_TOKEN be set from a .env file.
 *
 * Contract, pinned by Node's own process.loadEnvFile semantics:
 * - the file configures process.env when it exists;
 * - the real environment takes precedence over the file;
 * - a missing file is a silent no-op (the app stays fully configurable
 *   through the real environment alone).
 */

/** Unique key so the tests never collide with a real FIVECMS_* variable. */
const TEST_KEY = "FIVECMS_LOCAL_ENV_TEST_ONLY";

/** Writes an .env file into a fresh temporary directory. */
function writeTempEnvFile(contents: string): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-env-"));
	const file = path.join(dir, ".env");
	fs.writeFileSync(file, contents, "utf8");
	return file;
}

describe("loadLocalEnvFile", () => {
	afterEach(() => {
		// Literal property access: no-dynamic-delete forbids computed deletes.
		delete process.env.FIVECMS_LOCAL_ENV_TEST_ONLY;
	});

	it("loads the file values into process.env", () => {
		const file = writeTempEnvFile(`# a comment line is allowed\n${TEST_KEY}=from-file\n`);
		try {
			expect(loadLocalEnvFile(file)).toBe(true);
			expect(process.env[TEST_KEY]).toBe("from-file");
		} finally {
			fs.rmSync(path.dirname(file), { recursive: true, force: true });
		}
	});

	it("keeps the real environment in precedence over the file", () => {
		const file = writeTempEnvFile(`${TEST_KEY}=from-file\n`);
		process.env[TEST_KEY] = "from-environment";
		try {
			expect(loadLocalEnvFile(file)).toBe(true);
			expect(process.env[TEST_KEY]).toBe("from-environment");
		} finally {
			fs.rmSync(path.dirname(file), { recursive: true, force: true });
		}
	});

	it("is a silent no-op when the file is missing", () => {
		const missing = path.join(os.tmpdir(), "fivecms-env-absent-directory", ".env");
		expect(loadLocalEnvFile(missing)).toBe(false);
		expect(process.env[TEST_KEY]).toBeUndefined();
	});

	it("defaults to the .env file of the current working directory", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fivecms-env-cwd-"));
		fs.writeFileSync(path.join(dir, ".env"), `${TEST_KEY}=from-cwd\n`, "utf8");
		const previousCwd = process.cwd();
		process.chdir(dir);
		try {
			expect(loadLocalEnvFile()).toBe(true);
			expect(process.env[TEST_KEY]).toBe("from-cwd");
		} finally {
			process.chdir(previousCwd);
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
