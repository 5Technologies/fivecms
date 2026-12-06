/**
 * Machine-readable reasons for a failed navigation access.
 * Kept independent from GraphQL so the storage layer stays transport-agnostic
 * (same separation of concerns as {@link ./ContentAccessError.ts}).
 */
export const NavigationErrorCode = {
	/** No navigation source exists for the requested name. */
	NAVIGATION_NOT_FOUND: "NAVIGATION_NOT_FOUND",
	/** The source exists but cannot be served: unreadable or malformed. */
	NAVIGATION_UNUSABLE: "NAVIGATION_UNUSABLE",
} as const;

export type NavigationErrorCode = (typeof NavigationErrorCode)[keyof typeof NavigationErrorCode];

/**
 * Error raised by the navigation storage layer.
 *
 * Security contract: `message` must never contain absolute filesystem paths or
 * raw parser output, so it is safe to surface to API clients. Only validated
 * navigation names are ever embedded in messages.
 */
export class NavigationError extends Error {
	readonly code: NavigationErrorCode;

	constructor(message: string, code: NavigationErrorCode) {
		super(message);
		this.name = "NavigationError";
		this.code = code;
	}
}
