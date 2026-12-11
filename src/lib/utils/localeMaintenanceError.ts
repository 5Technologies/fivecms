/**
 * Machine-readable reasons for a failed locale files maintenance pass
 * (features/locale-files-maintenance.feature).
 * Kept in its own module, transport-agnostic, like the other storage-layer
 * error types in this directory.
 */
export const LocaleMaintenanceErrorCode = {
	/** The content root is missing or is not a readable directory. */
	CONTENT_ROOT_UNUSABLE: "CONTENT_ROOT_UNUSABLE",
	/** The locales root is missing or is not a writable directory. */
	LOCALES_ROOT_UNUSABLE: "LOCALES_ROOT_UNUSABLE",
	/** A configured locale name is not usable as a file name. */
	INVALID_LOCALE: "INVALID_LOCALE",
	/** A page source exists but could not be read or written. */
	PAGE_LOCALE_IO_FAILED: "PAGE_LOCALE_IO_FAILED",
} as const;

export type LocaleMaintenanceErrorCode =
	(typeof LocaleMaintenanceErrorCode)[keyof typeof LocaleMaintenanceErrorCode];

/**
 * Error raised by the locale files maintenance pass.
 *
 * Security contract (mirrors {@link ./contentAccessError.ts}): messages only
 * ever embed validated, root-relative page keys — never absolute filesystem
 * paths or raw parser output.
 */
export class LocaleMaintenanceError extends Error {
	readonly code: LocaleMaintenanceErrorCode;

	constructor(message: string, code: LocaleMaintenanceErrorCode) {
		super(message);
		this.name = "LocaleMaintenanceError";
		this.code = code;
	}
}
