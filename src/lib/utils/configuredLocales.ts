/**
 * Single reading of the app's configured locales, the `FIVECMS_LOCALES`
 * environment variable: a comma-separated list (e.g. `en,fr,cs`). HOW the app
 * is configured is an implementation choice the locale features deliberately
 * leave open (features/locale-files-maintenance.feature).
 *
 * Unset means no locale is configured: the maintenance pass then has no
 * locale files to bring in step, and content queries resolve no locale and
 * serve the source text (features/content-translations.feature).
 *
 * The FIRST declared locale is the app's default locale (COL arbitration,
 * TK-52/TK-53): callers rely on the preserved declaration order.
 */
export function configuredLocales(): string[] {
	const raw = process.env.FIVECMS_LOCALES;
	if (raw === undefined) return [];
	return raw
		.split(",")
		.map((locale) => locale.trim())
		.filter((locale) => locale !== "");
}
