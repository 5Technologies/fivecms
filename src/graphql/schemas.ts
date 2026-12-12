import fs from "fs";
import path from "path";
import { buildSiteLocaleEnumSDL } from "./siteLocale.js";

/**
 * Gather into one string all graphql schemas from a specified directory
 * @param dir the directory where .graphql files are stored
 * @returns all types, queries, etc. into one string that can be used by Apollo
 */
export function loadSchemaFiles(dir: string): string {
	const files = fs.readdirSync(dir);
	return files
		.map((file) => {
			if (file.endsWith(".graphql")) {
				return fs.readFileSync(path.join(dir, file), "utf8");
			}
			return "";
		})
		.join("\n");
}

/**
 * The assembled type definitions: the static schema files plus the `SiteLocale`
 * enum generated from FIVECMS_LOCALES when this module is imported (the startup
 * seam pinned by TK-53). An app configured with no locale gets a placeholder
 * enum value so the schema stays valid and queries never die on it.
 */
export const typeDefs = [
	loadSchemaFiles(path.join(import.meta.dirname, "schemas")),
	buildSiteLocaleEnumSDL(),
].join("\n");
