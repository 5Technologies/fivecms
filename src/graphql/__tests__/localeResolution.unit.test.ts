import { afterAll, describe, expect, it } from "vitest";

/**
 * Unit tests for the locale resolution seam (features/content-translations.feature,
 * slice 1): explicit SiteLocale > Accept-Language > default locale.
 *
 * FIVECMS_LOCALES is set before the module imports so the startup-built
 * locale set (src/graphql/siteLocale.ts) sees "en,fr,cs" with "en" as the
 * default (first declared, COL arbitration 2) - the same seam as the
 * contentTranslations integration suite.
 */

const previousLocalesEnv = process.env.FIVECMS_LOCALES;
process.env.FIVECMS_LOCALES = "en,fr,cs";

const { acceptLanguageOf, browserLocale, resolveLocale, UnsupportedLocaleError } =
	await import("../localeResolution.js");

afterAll(() => {
	if (previousLocalesEnv === undefined) delete process.env.FIVECMS_LOCALES;
	else process.env.FIVECMS_LOCALES = previousLocalesEnv;
});

describe("resolveLocale — precedence", () => {
	it("the explicit locale wins over the browser preference", () => {
		expect(resolveLocale("fr", "cs")).toBe("fr");
	});

	it("the browser preference drives the read with no explicit locale", () => {
		expect(resolveLocale(undefined, "cs")).toBe("cs");
	});

	it("no explicit locale and no header falls back to the default locale", () => {
		expect(resolveLocale(undefined, undefined)).toBe("en");
	});

	it("an unsupported browser preference falls back to the default, never an error", () => {
		expect(resolveLocale(undefined, "de")).toBe("en");
	});

	it("an explicit enum value the app was not configured with is rejected by name", () => {
		expect(() => resolveLocale("NONE", undefined)).toThrow(UnsupportedLocaleError);
		// The message names the rejected locale, sanitized, never a path.
		expect(() => resolveLocale("NONE", undefined)).toThrow(/Locale "NONE" is not supported/);
	});
});

describe("browserLocale — Accept-Language parsing", () => {
	it("matches supported tags case-insensitively", () => {
		expect(browserLocale("CS")).toBe("cs");
	});

	it("a regional tag falls back to its base language", () => {
		expect(browserLocale("fr-CA")).toBe("fr");
	});

	it("honors q-value ordering, highest preference first", () => {
		expect(browserLocale("en;q=0.2,cs;q=0.9")).toBe("cs");
	});

	it("drops zero-weight entries but keeps the header order for ties", () => {
		expect(browserLocale("cs;q=0,fr")).toBe("fr");
		expect(browserLocale("cs,fr")).toBe("cs");
	});

	it("returns undefined when nothing in the header is supported", () => {
		expect(browserLocale("de-AT,de;q=0.9")).toBeUndefined();
		expect(browserLocale("")).toBeUndefined();
	});

	it("accepts the duplicated-header array form", () => {
		expect(browserLocale(["de", "cs"])).toBe("cs");
	});
});

describe("acceptLanguageOf — Apollo context seam", () => {
	it("reads req.headers['accept-language'] from the request context", () => {
		const context = { req: { headers: { "accept-language": "cs" } } };
		expect(acceptLanguageOf(context)).toBe("cs");
	});

	it("tolerates contexts without a request or without headers", () => {
		expect(acceptLanguageOf(undefined)).toBeUndefined();
		expect(acceptLanguageOf({})).toBeUndefined();
		expect(acceptLanguageOf({ req: {} })).toBeUndefined();
		expect(acceptLanguageOf({ req: { headers: {} } })).toBeUndefined();
	});
});
