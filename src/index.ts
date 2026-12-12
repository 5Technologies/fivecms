import { loadLocalEnvFile } from "./lib/utils/localEnvFile.js";
import { getContentsClass } from "./lib/utils/getContents.js";
import { localesRoot } from "./lib/utils/contentTranslations.js";
import { configuredLocales } from "./lib/utils/configuredLocales.js";
import { runStartupLocaleMaintenance } from "./lib/utils/startupLocaleMaintenance.js";

// Configuration first: the .env file is read before anything captures it.
// The SiteLocale enum (FIVECMS_LOCALES) and the editing gate
// (FIVECMS_EDITING_TOKEN) take their values when the GraphQL modules load -
// the startup seam pinned by TK-53 - so startGraphqlServer is imported
// dynamically, only once the environment is in place.
if (loadLocalEnvFile()) {
	console.log("[startup] environment loaded from .env");
}

const { startGraphqlServer } = await import("./graphql/server.js");

// Rule 1 of features/locale-maintenance-wiring.feature: one maintenance
// pass over the locale files at every start, before the content is served.
// Rule 5 (CEO decision): the pass logs and continues, it never stops startup.
runStartupLocaleMaintenance({
	contentRoot: getContentsClass.CONTENT_PATH,
	localesRoot: localesRoot(),
	locales: configuredLocales(),
	logStartup: (message) => {
		console.log(`[startup] ${message}`);
	},
});

void startGraphqlServer();
