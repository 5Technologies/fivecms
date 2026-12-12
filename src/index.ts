import { startGraphqlServer } from "./graphql/server.js";
import { getContentsClass } from "./lib/utils/getContents.js";
import { localesRoot } from "./lib/utils/contentTranslations.js";
import { configuredLocales } from "./lib/utils/configuredLocales.js";
import { runStartupLocaleMaintenance } from "./lib/utils/startupLocaleMaintenance.js";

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
