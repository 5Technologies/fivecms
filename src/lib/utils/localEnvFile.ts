/**
 * Local `.env` file loading, the startup seam that makes the FIVECMS_*
 * variables settable from a file (TK-72).
 *
 * `FIVECMS_LOCALES` and `FIVECMS_EDITING_TOKEN` are captured when the GraphQL
 * modules load - the `SiteLocale` enum and the `updateTranslation` gate are
 * schema-shape decisions made at import time (the seam pinned by TK-53) - so
 * src/index.ts must read the environment file BEFORE importing those modules.
 *
 * Semantics are Node's own (`process.loadEnvFile`, engines >= 22.18):
 * - a missing file is not an error: the app is equally configurable through
 *   the real environment (CI, containers, exported variables, ...);
 * - variables already present in the real environment win over the file, so
 *   deployments and CI keep the last word;
 * - `.env` is git-ignored; `.env.example` documents the supported variables.
 */
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Loads `filePath` (default: the `.env` file in the current working
 * directory) into `process.env`. Returns true when a file was found and
 * loaded, false when there was none.
 */
export function loadLocalEnvFile(filePath: string = path.join(process.cwd(), ".env")): boolean {
	if (!existsSync(filePath)) return false;
	process.loadEnvFile(filePath);
	return true;
}
