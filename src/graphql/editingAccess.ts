/**
 * Schema-level access gate for the updateTranslation mutation
 * (features/content-translation-editing.feature, slice 2B, TK-64).
 *
 * COL arbitration 3 pins the seam: `FIVECMS_EDITING_TOKEN` is captured when
 * this module loads, the same startup seam as `FIVECMS_LOCALES` / the
 * SiteLocale enum. Without it the mutation is not in the schema AT ALL:
 * exposure is a schema-shape decision made at import time, never a runtime
 * guard. With it, the mutation is exposed and every request must present the
 * token on the HTTP header `x-editing-token`, read at the Apollo context seam
 * `contextValue.req.headers["x-editing-token"]` (same shape as the slice 1
 * `accept-language` header).
 *
 * Security contract: refusals state the failure in words ("missing",
 * "invalid") and never reveal the configured token; the comparison runs over
 * SHA-256 digests with `timingSafeEqual` so neither the value nor a prefix can
 * leak through timing.
 */
import { createHash, timingSafeEqual } from "node:crypto";

/** Machine-readable refusal reasons for an editing request. */
export const EditingAccessErrorCode = {
	TOKEN_MISSING: "TOKEN_MISSING",
	TOKEN_INVALID: "TOKEN_INVALID",
} as const;

export type EditingAccessErrorCode =
	(typeof EditingAccessErrorCode)[keyof typeof EditingAccessErrorCode];

/** Raised when a request does not present the configured editing token. */
export class EditingAccessError extends Error {
	readonly code: EditingAccessErrorCode;

	constructor(message: string, code: EditingAccessErrorCode) {
		super(message);
		this.name = "EditingAccessError";
		this.code = code;
	}
}

/**
 * The editing token captured once when this module loads (the pinned startup
 * seam). An empty value is no token: configuring `FIVECMS_EDITING_TOKEN=""`
 * must not expose the mutation to requests presenting an empty header.
 */
const capturedEditingToken: string = process.env.FIVECMS_EDITING_TOKEN ?? "";

/** True when an editing token was configured at startup: expose the mutation. */
export function editingEnabled(): boolean {
	return capturedEditingToken !== "";
}

/**
 * The mutation SDL, appended to the schema only when {@link editingEnabled}.
 * The updated entry comes back with its four fields (the shape the feature's
 * architecture note resolves); `locale` reuses the read side's SiteLocale enum
 * as the editing vocabulary.
 */
export function buildEditingMutationSDL(): string {
	return [
		"type UpdatedTranslation {",
		"\tmsgid: String!",
		"\tmsgstr: String!",
		"\tlocale: String!",
		"\tpage: String!",
		"}",
		"",
		"type Mutation {",
		"\tupdateTranslation(",
		"\t\tpath: String!",
		"\t\tlocale: SiteLocale!",
		"\t\tmsgid: String!",
		"\t\tmsgstr: String!",
		"\t): UpdatedTranslation!",
		"}",
	].join("\n");
}

/**
 * The request gate, called first inside the mutation resolver: a request
 * without the configured token is refused before any file is read or written.
 * Messages name the failure in words only; the configured token value is
 * never revealed.
 */
export function assertEditingTokenPresented(context: unknown): void {
	if (!editingEnabled()) {
		throw new EditingAccessError(
			"Translation editing is disabled: no editing token is configured for this app.",
			EditingAccessErrorCode.TOKEN_MISSING,
		);
	}

	const presented = presentedTokenOf(context);
	if (presented === undefined) {
		throw new EditingAccessError(
			"Missing editing token: the request did not present the x-editing-token header.",
			EditingAccessErrorCode.TOKEN_MISSING,
		);
	}
	if (!tokensMatch(presented, capturedEditingToken)) {
		throw new EditingAccessError(
			"Invalid editing token: the presented x-editing-token is not the configured one.",
			EditingAccessErrorCode.TOKEN_INVALID,
		);
	}
}

/**
 * Extracts the `x-editing-token` header from an Apollo context value
 * (`contextValue.req.headers`), the same defensive shape walk as
 * `acceptLanguageOf` on the read side. Only a single string header can carry
 * a token; anything else counts as not presented.
 */
function presentedTokenOf(context: unknown): string | undefined {
	if (typeof context !== "object" || context === null) return undefined;
	const req: unknown = (context as { req?: unknown }).req;
	if (typeof req !== "object" || req === null) return undefined;
	const headers: unknown = (req as { headers?: unknown }).headers;
	if (typeof headers !== "object" || headers === null) return undefined;
	const value: unknown = (headers as Record<string, unknown>)["x-editing-token"];
	return typeof value === "string" ? value : undefined;
}

/** Constant-time comparison over digests: the token never leaks by timing. */
function tokensMatch(presented: string, configured: string): boolean {
	const presentedDigest = createHash("sha256").update(presented).digest();
	const configuredDigest = createHash("sha256").update(configured).digest();
	return timingSafeEqual(presentedDigest, configuredDigest);
}
