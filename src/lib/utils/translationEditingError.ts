/**
 * Machine-readable reasons for a failed translation edit
 * (features/content-translation-editing.feature, slice 2B). Kept independent
 * from GraphQL, same convention as ContentAccessError: `message` is
 * client-safe and embeds only the msgid, the configured locale and the
 * content-root-relative page key, never a filesystem path.
 */
export const TranslationEditingErrorCode = {
	/** The msgid is not recorded by the locale file of the targeted page x locale. */
	MSGID_NOT_RECORDED: "MSGID_NOT_RECORDED",
	/** The targeted locale file exists but could not be read back or written. */
	LOCALE_FILE_IO_FAILED: "LOCALE_FILE_IO_FAILED",
} as const;

export type TranslationEditingErrorCode =
	(typeof TranslationEditingErrorCode)[keyof typeof TranslationEditingErrorCode];

/** Error raised by the translation editing storage layer. */
export class TranslationEditingError extends Error {
	readonly code: TranslationEditingErrorCode;

	constructor(message: string, code: TranslationEditingErrorCode) {
		super(message);
		this.name = "TranslationEditingError";
		this.code = code;
	}
}
