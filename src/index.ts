import path from "node:path";
import { startGraphqlServer } from "./graphql/server.js";
import { getContentsClass } from "./lib/utils/getContents.js";
import { runStartupLocaleMaintenance } from "./lib/utils/startupLocaleMaintenance.js";

/**
 * The app learns its configured locales from the `FIVECMS_LOCALES`
 * environment variable, a comma-separated list (e.g. `en,fr,cs`). HOW the
 * app is configured is an implementation choice the locale features
 * deliberately leave open. Unset means no locale is configured: the
 * maintenance pass still runs at every start, it just has no locale files
 * to bring in step.
 */
function configuredLocales(): string[] {
	const raw = process.env.FIVECMS_LOCALES;
	if (raw === undefined) return [];
	return raw
		.split(",")
		.map((locale) => locale.trim())
		.filter((locale) => locale !== "");
}

// Rule 1 of features/locale-maintenance-wiring.feature: one maintenance
// pass over the locale files at every start, before the content is served.
// Rule 5 (CEO decision): the pass logs and continues, it never stops startup.
runStartupLocaleMaintenance({
	contentRoot: getContentsClass.CONTENT_PATH,
	localesRoot: path.resolve(getContentsClass.CONTENT_PATH, "..", "locales"),
	locales: configuredLocales(),
	logStartup: (message) => {
		console.log(`[startup] ${message}`);
	},
});

void startGraphqlServer();
