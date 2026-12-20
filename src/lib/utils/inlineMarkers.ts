/**
 * The PURE emphasis-marker layer of the gettext translation chain (TK-85
 * round table §3.1/§3.4–§3.6, chain plan §4 phase 1): validator and parser in
 * ONE linear left-to-right scan over the four reserved tokens.
 *
 * Contract properties pinned by the phase 1 suite (Thomas, chain step 2a):
 * - total: `parseMarkers` never throws and always classifies any input
 *   string into `ok` or one of the four malformed reasons;
 * - msgstr-only: arity 1 — validation is a property of the msgstr alone, a
 *   pair-count comparison against a msgid is structurally impossible (§3.5);
 * - zero-pair msgstrs are valid (§3.5), literal non-reserved braces are plain
 *   text (§3.2), both nesting spellings validate (§3.6) — canonical
 *   emphasis-around-strong is an EMISSION rule (phase 4), never a parse
 *   rewrite;
 * - `stripTokens` is the token-stripping inverse of extraction (§3.3): by
 *   construction, stripping a markers msgid yields the historical flat msgid.
 *
 * Phase 1 landed this module as an import-free leaf; phase 2 now consumes
 * `RESERVED_TOKEN_RE` (`mdastMsgid`) and `stripTokens` (`maintainLocaleFiles`)
 * as planned. Phases 3–4 plug `parseMarkers` into their own units.
 */

/**
 * Exactly the four reserved tokens — `{em}`, `{/em}`, `{strong}`,
 * `{/strong}` — and nothing else. Near-misses (`{emx}`), case variants
 * (`{STRONG}`) and literal braces (`{des accolades}`) never match: they are
 * plain text.
 */
export const RESERVED_TOKEN_RE = /\{\/?(?:em|strong)\}/;

/** One node of the parsed inline token stream (phase 4 maps it onto mdast). */
export type InlineToken =
	| { type: "text"; value: string }
	| { type: "emphasis"; children: InlineToken[] }
	| { type: "strong"; children: InlineToken[] };

/** The four malformed families of decision 4 (§3.4), first hit wins. */
export type MarkerMalformedReason = "unclosed" | "stray-closer" | "crossing" | "empty-pair";

/** Total outcome of the scan: a token stream, or the first defect found. */
export type MarkerParse =
	{ ok: true; tokens: InlineToken[] } | { ok: false; reason: MarkerMalformedReason };

type MarkerStyle = "emphasis" | "strong";

const OPENER_STYLES: ReadonlyMap<string, MarkerStyle> = new Map([
	["{em}", "emphasis"],
	["{strong}", "strong"],
]);

const CLOSER_STYLES: ReadonlyMap<string, MarkerStyle> = new Map([
	["{/em}", "emphasis"],
	["{/strong}", "strong"],
]);

/** Global scan copy: `exec` finds the earliest reserved token at or after `lastIndex`. */
const RESERVED_TOKEN_SCAN_RE = new RegExp(RESERVED_TOKEN_RE.source, "g");

/** Global strip copy backing the extraction inverse (see `stripTokens`). */
const RESERVED_TOKEN_STRIP_RE = new RegExp(RESERVED_TOKEN_RE.source, "g");

/**
 * Validate and parse in one pass: a single linear scan (cursor strictly
 * increasing, one `exec` per token — no lookahead passes, no recursion, so
 * termination is structural, never wall-clock) building the token stream on a
 * stack. The first defect found left-to-right decides the malformed reason:
 *
 * - `stray-closer`: a closer with no open pair at all (or of a style never
 *   opened);
 * - `crossing`: a closer whose style IS open deeper in the stack but is not
 *   the innermost open pair;
 * - `empty-pair`: a pair with no content between the tokens (not
 *   round-trip-safe, §3.6 probe);
 * - `unclosed`: any pair still open at the end of the string.
 */
export function parseMarkers(msgstr: string): MarkerParse {
	const root: InlineToken[] = [];
	const stack: { style: MarkerStyle; children: InlineToken[] }[] = [];

	const emit = (token: InlineToken): void => {
		const parentChildren = stack.length === 0 ? root : stack[stack.length - 1].children;
		parentChildren.push(token);
	};

	let cursor = 0;
	while (cursor < msgstr.length) {
		RESERVED_TOKEN_SCAN_RE.lastIndex = cursor;
		const match = RESERVED_TOKEN_SCAN_RE.exec(msgstr);
		if (match === null) {
			emit({ type: "text", value: msgstr.slice(cursor) });
			break;
		}
		if (match.index > cursor) {
			emit({ type: "text", value: msgstr.slice(cursor, match.index) });
		}
		const token = match[0];
		const openerStyle = OPENER_STYLES.get(token);
		if (openerStyle !== undefined) {
			stack.push({ style: openerStyle, children: [] });
		} else {
			const closerStyle = CLOSER_STYLES.get(token);
			const top = stack.length === 0 ? undefined : stack[stack.length - 1];
			if (top === undefined || top.style !== closerStyle) {
				const crossed =
					closerStyle !== undefined && stack.some((frame) => frame.style === closerStyle);
				return { ok: false, reason: crossed ? "crossing" : "stray-closer" };
			}
			if (top.children.length === 0) {
				return { ok: false, reason: "empty-pair" };
			}
			stack.pop();
			emit({ type: closerStyle, children: top.children });
		}
		cursor = match.index + token.length;
	}

	if (stack.length > 0) {
		return { ok: false, reason: "unclosed" };
	}
	return { ok: true, tokens: root };
}

/**
 * Decision 4 at catalog-build time: valid or not, nothing else. `===
 * parseMarkers(msgstr).ok` by construction — one scan, one source of truth.
 */
export function validateMarkers(msgstr: string): boolean {
	return parseMarkers(msgstr).ok;
}

/**
 * The extraction inverse (§3.3): removes exactly the four reserved tokens,
 * leaving literal braces and near-misses untouched, so
 * `stripTokens(markersMsgid) === flatMsgid` for every markers msgid built by
 * phase 2 extraction.
 */
export function stripTokens(msgid: string): string {
	return msgid.replace(RESERVED_TOKEN_STRIP_RE, "");
}
