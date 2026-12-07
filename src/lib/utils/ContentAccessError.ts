/**
 * Machine-readable reasons for a failed content access.
 * Kept independent from GraphQL so the storage layer stays transport-agnostic.
 */
export const ContentAccessErrorCode = {
	/** The requested path was rejected by validation (absolute, traversal, symlink escape). */
	INVALID_CONTENT_PATH: "INVALID_CONTENT_PATH",
	/** No content file exists at the validated path. */
	CONTENT_NOT_FOUND: "CONTENT_NOT_FOUND",
	/** The file exists but could not be read (unexpected I/O failure). */
	CONTENT_READ_FAILED: "CONTENT_READ_FAILED",
} as const;

export type ContentAccessErrorCode =
	(typeof ContentAccessErrorCode)[keyof typeof ContentAccessErrorCode];

/**
 * Error raised by the content storage layer.
 *
 * Security contract: `message` must never contain absolute filesystem paths,
 * so it is safe to surface to API clients. Only validated, content-root-relative
 * paths are ever embedded in messages.
 */
export class ContentAccessError extends Error {
	readonly code: ContentAccessErrorCode;

	constructor(message: string, code: ContentAccessErrorCode) {
		super(message);
		this.name = "ContentAccessError";
		this.code = code;
	}
}
