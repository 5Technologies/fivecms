/**
 * Startup wiring seam for the locale files maintenance pass
 * (features/locale-maintenance-wiring.feature, round 4).
 *
 * `runStartupLocaleMaintenance` is the single pass the app performs at EVERY
 * start, before content is served: src/index.ts calls it as part of the
 * startup flow. The first start creates the locale tree, later starts pick
 * up the content drift since the previous start (Rule 1).
 *
 * Failure policy (Rule 5, CEO decision of TK-47: "log the failure and keep
 * starting"): this function NEVER throws. A failed pass (unusable locales
 * root, locale name unusable as a file name, ...) is reported through
 * `logStartup` and the app keeps starting. The semantics of the
 * {@link LocaleMaintenanceError}s raised by the pass itself are unchanged -
 * the startup entry point is what captures and logs them.
 */
import { formatRawAsteriskWarningLine, maintainLocaleFiles } from "./maintainLocaleFiles.js";
import type { LocaleMaintenanceInput } from "./maintainLocaleFiles.js";

/** Input of the startup pass: the maintenance configuration plus the startup log sink. */
export type StartupLocaleMaintenanceInput = LocaleMaintenanceInput & {
	/** Startup log sink: where the app reports a failed maintenance pass. */
	logStartup: (message: string) => void;
};

/**
 * Runs the locale files maintenance pass at app start, logging and continuing
 * on failure: the app never crashes at startup because of its locale files.
 */
export function runStartupLocaleMaintenance(input: StartupLocaleMaintenanceInput): void {
	const { logStartup, ...maintenanceInput } = input;

	try {
		const report = maintainLocaleFiles(maintenanceInput);
		for (const file of report.files) {
			for (const warning of file.warnings) {
				logStartup(formatRawAsteriskWarningLine(file.file, warning.msgid));
			}
		}
	} catch (error) {
		const reason = error instanceof Error ? error.message : "unexpected error";
		logStartup(`The locale files could not be maintained at startup: ${reason}`);
	}
}
