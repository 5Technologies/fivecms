/**
 * The startup-built `SiteLocale` GraphQL enum (features/content-translations.feature).
 *
 * The supported locale set comes from `FIVECMS_LOCALES` and is captured once
 * when this module loads, i.e. at schema/resolver import time (the seam pinned
 * by TK-53): the enum SDL is generated at import, and a locale outside the
 * configured set fails variable coercion with graphql-js' own sanitized
 * message naming the rejected value (e.g. `Value "de" does not exist in
 * "SiteLocale" enum.`), in the same clean error family as the path errors
 * (features/content-page.feature) - no filesystem path can leak through it.
 *
 * A locale name doubles as an enum value name, so names are sanitized to the
 * GraphQL enum-name grammar; the sanitized name maps back to the configured
 * locale for resolution. With no configured locale the enum carries a single
 * placeholder value, keeping the schema valid: an unconfigured app supports no
 * locale, so any explicit locale is rejected by the resolver guard below.
 */
import { configuredLocales } from "../lib/utils/configuredLocales.js";

/** Placeholder enum value for an app configured with no locale. */
const NO_LOCALE_PLACEHOLDER = "NONE";

/** Maps each sanitized enum value name back to its configured locale. */
const localeByEnumName = new Map<string, string>();

/** Brings a configured locale into the GraphQL enum-name grammar. */
function enumNameForLocale(locale: string): string {
	const name = locale.replace(/[^_A-Za-z0-9]/g, "_");
	return /^[0-9]/.test(name) ? `_${name}` : name;
}

for (const locale of configuredLocales()) {
	const enumName = enumNameForLocale(locale);
	if (!localeByEnumName.has(enumName)) localeByEnumName.set(enumName, locale);
}

/** The enum values, in FIVECMS_LOCALES declaration order. */
export function siteLocaleEnumNames(): string[] {
	return localeByEnumName.size > 0 ? [...localeByEnumName.keys()] : [NO_LOCALE_PLACEHOLDER];
}

/** The SDL block defining `SiteLocale`, appended to the schema at import time. */
export function buildSiteLocaleEnumSDL(): string {
	const values = siteLocaleEnumNames()
		.map((name) => `\t${name}`)
		.join("\n");
	return `enum SiteLocale {\n${values}\n}`;
}

/**
 * The configured locale behind an enum value, or undefined for a name the app
 * was not configured with (the resolver turns that into the unsupported
 * locale error; normally graphql-js coercion already rejected it).
 */
export function localeFromSiteLocale(enumName: string): string | undefined {
	return localeByEnumName.get(enumName);
}

/** The default locale: the first configured one, or undefined when none is. */
export function defaultSiteLocale(): string | undefined {
	for (const locale of localeByEnumName.values()) return locale;
	return undefined;
}

/** The configured locales a browser preference may match, declaration order. */
export function supportedLocales(): string[] {
	return [...localeByEnumName.values()];
}
