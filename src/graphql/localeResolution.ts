/**
 * Locale resolution for content queries (features/content-translations.feature).
 *
 * Precedence (COL arbitration, TK-52): explicit `SiteLocale` argument > the
 * reader's browser preference carried on the HTTP `Accept-Language` request
 * header (COL arbitration 3, pinned at the Apollo context seam
 * `contextValue.req.headers["accept-language"]`) > the app's default locale
 * (the first configured locale, COL arbitration 2).
 *
 * A browser preference the app does not support falls back to the default
 * locale and NEVER fails the query (COL arbitration 1); only the explicit
 * parameter produces the unsupported-locale error - and at the GraphQL seam
 * the enum coercion rejects out-of-set values before this resolver runs, the
 * guard below is the defense in depth for the placeholder case (an app
 * configured with no locale).
 */
import { defaultSiteLocale, localeFromSiteLocale, supportedLocales } from "./siteLocale.js";

/**
 * Raised when an explicit locale names something the app was not configured
 * with. The message is client-safe: it names only the rejected locale, never
 * a filesystem path (same sanitized family as the content path errors).
 */
export class UnsupportedLocaleError extends Error {
	readonly locale: string;

	constructor(locale: string) {
		super(`Locale "${locale}" is not supported by the app.`);
		this.name = "UnsupportedLocaleError";
		this.locale = locale;
	}
}

/** The header shape Apollo context integrations expose (`req.headers`). */
export type AcceptLanguageHeader = string | string[] | undefined;

/**
 * The locale a read is served in: the explicit `SiteLocale` enum value when
 * given, else the browser preference, else the default locale. Returns null
 * when the app is configured with no locale at all: the read then stays on
 * the source text, never an error.
 */
export function resolveLocale(
	explicitEnumValue: string | undefined,
	acceptLanguage: AcceptLanguageHeader,
): string | null {
	if (explicitEnumValue !== undefined) {
		const locale = localeFromSiteLocale(explicitEnumValue);
		if (locale === undefined) throw new UnsupportedLocaleError(explicitEnumValue);
		return locale;
	}
	return browserLocale(acceptLanguage) ?? defaultSiteLocale() ?? null;
}

/** The first supported locale the Accept-Language header asks for. */
export function browserLocale(acceptLanguage: AcceptLanguageHeader): string | undefined {
	if (acceptLanguage === undefined) return undefined;

	const header = Array.isArray(acceptLanguage) ? acceptLanguage.join(",") : acceptLanguage;
	const supported = new Map(supportedLocales().map((locale) => [locale.toLowerCase(), locale]));
	if (supported.size === 0) return undefined;

	const preferences = header
		.split(",")
		.map((part, index) => ({
			tag: (part.split(";")[0] ?? "").trim().toLowerCase(),
			quality: qualityOf(part),
			index,
		}))
		// Highest q first, the header's own order breaking ties.
		.sort((a, b) => b.quality - a.quality || a.index - b.index);

	for (const { tag } of preferences) {
		if (tag === "") continue;
		const exact = supported.get(tag);
		if (exact !== undefined) return exact;
		// Browser tags carry a region: "fr-CA" still asks for "fr".
		const base = supported.get(tag.split("-")[0] ?? "");
		if (base !== undefined) return base;
	}
	return undefined;
}

/** The q-value of one Accept-Language entry, 1 when absent or unparsable. */
function qualityOf(part: string): number {
	const match = /;\s*q=(\d*\.?\d+)/i.exec(part);
	if (match === null) return 1;
	const quality = Number(match[1]);
	return Number.isFinite(quality) ? quality : 0;
}

/** Extracts the accept-language header value from an Apollo context value. */
export function acceptLanguageOf(context: unknown): AcceptLanguageHeader {
	if (typeof context !== "object" || context === null) return undefined;
	const req: unknown = (context as { req?: unknown }).req;
	if (typeof req !== "object" || req === null) return undefined;
	const headers: unknown = (req as { headers?: unknown }).headers;
	if (typeof headers !== "object" || headers === null) return undefined;
	const value: unknown = (headers as Record<string, unknown>)["accept-language"];
	if (typeof value === "string") return value;
	if (Array.isArray(value))
		return value.filter((entry): entry is string => typeof entry === "string");
	return undefined;
}
