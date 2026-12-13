/**
 * The component section markers of the FiveCMS page format, extracted as the
 * single shared definition (DRY): the section splitter (`parseMarkdown`), the
 * locale maintenance pass (`maintainLocaleFiles`) and the mdast translation
 * seam (`mdastTranslation`) all recognize the same markers, so a block can
 * never be structure for one reader and content for another.
 */
import type { RootContent } from "mdast";

/** Opens a component section: `--"ComponentName`. */
export const COMPONENT_MARKER_START = `--"`;

/** Closes a component section: `"--`. */
export const COMPONENT_MARKER_END = `"--`;

/**
 * True for the component section marker paragraphs (`--"ComponentName` and
 * `"--`): they structure the page for rendering, they are not presented
 * content, so they are never msgids and never translated.
 */
export function isComponentMarker(block: RootContent): boolean {
	if (block.type !== "paragraph") return false;
	const first = block.children[0];
	return (
		first.type === "text" &&
		(first.value.startsWith(COMPONENT_MARKER_START) || first.value.startsWith(COMPONENT_MARKER_END))
	);
}
