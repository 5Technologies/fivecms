import type { RootContent } from "mdast";

/**
 * Concatenates the text of a Markdown AST node, in document order.
 *
 * Shared by the locale maintenance pass (`maintainLocaleFiles`) and the
 * structured view (`parseMarkdown`): both sides derive list item texts the
 * same way, so the msgids recorded on disk and the texts served by the API
 * can never drift apart (DRY, features/content-translations.feature).
 */
export function nodeText(node: RootContent): string {
	if ("value" in node) return node.value;
	if ("children" in node) return node.children.map((child) => nodeText(child)).join("");
	return "";
}
