import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { FiveMarkdowns, parseMarkdown } from "./parseMarkdown.js";
import { ContentAccessError, ContentAccessErrorCode } from "./contentAccessError.js";
import { pageKeyOf } from "./maintainLocaleFiles.js";
import type { TranslationCatalog } from "./contentTranslations.js";

/**
 * Frontmatter mapping as served to clients. gray-matter types YAML values as
 * `any`; the storage layer pins them to `unknown` here and the JSON scalar
 * (src/graphql/scalars/jsonScalar.ts) is the single runtime gate that decides
 * what may cross the API boundary.
 */
export type FrontmatterData = Record<string, unknown>;

/**
 * Storage-layer view of a parsed document: the gray-matter wrapper with its
 * `data` mapping typed instead of the implicit `any` from gray-matter.
 */
export type Frontmatter = Omit<matter.GrayMatterFile<string>, "data"> & {
	data: FrontmatterData;
};

export type Content = {
	path: string;
	rawMarkdown: string;
	frontmatter?: Frontmatter;
	sections: FiveMarkdowns;
};

type ResolvedContentPath = {
	/** Absolute path to read from disk. Internal only, never exposed to clients. */
	absolutePath: string;
	/** Path relative to CONTENT_PATH. This is what `Content.path` exposes. */
	relativePath: string;
};

export class getContentsClass {
	private static readonly _CONTENT_PATH = path.join(
		import.meta.dirname,
		"..",
		"..",
		"data",
		"content",
	);

	public static get CONTENT_PATH() {
		return getContentsClass._CONTENT_PATH;
	}

	/**
	 * Recursively gathers all `.md` files from the CONTENT directory
	 * and parses them into a structured content format suitable for GraphQL.
	 *
	 * @returns {Content[]} An array of content objects, each containing:
	 * - `path`: The file path relative to CONTENT_PATH.
	 * - `rawMarkdown`: The unprocessed Markdown content.
	 * - `frontmatter`: Parsed YAML frontmatter (if present), using `gray-matter`.
	 * - `sections`: Processed Markdown sections in a structured format (e.g., for rendering).
	 *
	 * @see {@link https://github.com/jonschlinkert/gray-matter gray-matter} for frontmatter parsing.
	 */
	static getContents(): Content[] {
		const files = fs.readdirSync(this.CONTENT_PATH, { recursive: true });

		const contents: Content[] = [];
		for (const file of files) {
			if (typeof file !== "string") continue;
			if (!file.endsWith(".md")) continue;

			contents.push(this.getContent(file));
		}

		return contents;
	}

	/**
	 * Retrieves a content file and parses it into a GraphQL-ready format.
	 * Automatically resolves the path to `page.md` if not explicitly provided.
	 *
	 * The input path is validated (see {@link resolveContentPath}): it must stay
	 * inside CONTENT_PATH. The returned `path` is relative to CONTENT_PATH so no
	 * absolute server path is ever exposed.
	 *
	 * Under the hood, it uses:
	 * - `gray-matter` for parsing YAML frontmatter
	 * - `unified` (`remarkParse`, `remarkStringify`) for processing Markdown
	 *
	 * @param filePath - The directory path where the `page.md` file is located.
	 *                   If a directory is given, it appends `/page.md` automatically.
	 * @param catalogFor - Optional translation seam (slice 3, frozen contract):
	 *                   given the validated page key, returns the msgid -> msgstr
	 *                   catalog the read applies to the mdast BEFORE stringify +
	 *                   projection, so `rawSection` and `elements` stay coherent.
	 *                   Omitted, the source text is served and no locale file is
	 *                   read. `rawMarkdown` and `frontmatter` are never translated.
	 * @returns {Content} The parsed content object with raw Markdown, frontmatter, and structured sections.
	 *
	 * @throws {ContentAccessError} If the path is invalid or the content cannot be read.
	 *
	 * @see {@link https://github.com/jonschlinkert/gray-matter gray-matter} for frontmatter parsing.
	 * @see {@link https://github.com/unifiedjs/unified unified} for Markdown processing.
	 */
	static getContent(
		filePath: string,
		catalogFor?: (pageKey: string) => TranslationCatalog,
	): Content {
		const { absolutePath, relativePath } = this.resolveContentPath(filePath);

		let rawMarkdown: string;
		try {
			rawMarkdown = this.getMarkdown(absolutePath);
		} catch (error) {
			throw this.toContentAccessError(error, relativePath);
		}

		// gray-matter types its YAML payload as `any`; pin it to the typed
		// boundary at the source so no `any` leaks downstream (see {@link Frontmatter}).
		const frontmatter: Frontmatter = matter(rawMarkdown);

		const catalog = catalogFor === undefined ? undefined : catalogFor(pageKeyOf(relativePath));
		// Only pass the catalog when the read carries one: an untranslated read
		// keeps calling parseMarkdown with its single source argument.
		const sections =
			catalog === undefined ? parseMarkdown(rawMarkdown) : parseMarkdown(rawMarkdown, catalog);

		return { path: relativePath, rawMarkdown, frontmatter, sections };
	}

	/**
	 * Reads and returns the raw Markdown content from a file.
	 * Automatically appends `/page.md` to the path if not already specified.
	 *
	 * This is a raw reader: path validation happens upstream in
	 * {@link resolveContentPath}, so callers must only pass paths that were
	 * already resolved against CONTENT_PATH.
	 *
	 * @param filePath - The path to the file or directory containing `page.md`.
	 *                   If a directory is provided, it resolves to `page.md` within that directory.
	 * @returns {string} The raw Markdown content as a UTF-8 string.
	 *
	 * @throws {Error} If the file does not exist or cannot be read.
	 */
	static getMarkdown(filePath: string): string {
		if (!filePath.endsWith("page.md") && !filePath.endsWith("/")) filePath += "/page.md";
		if (!filePath.endsWith("page.md")) filePath += "page.md";

		return fs.readFileSync(filePath, { encoding: "utf-8" });
	}

	/**
	 * Validates a user-supplied content path and resolves it against CONTENT_PATH.
	 *
	 * Rejected inputs:
	 * - absolute paths (POSIX or Windows) and UNC paths;
	 * - any `..` segment (path traversal);
	 * - null bytes;
	 * - resolved paths escaping CONTENT_PATH (defense in depth);
	 * - existing paths whose realpath escapes CONTENT_PATH (symlink escape).
	 *
	 * `page.md` is appended when the input does not already point to it.
	 *
	 * @param inputPath - The untrusted, content-root-relative path.
	 * @returns {ResolvedContentPath} The validated absolute path (internal) and
	 *          the normalized path relative to CONTENT_PATH (client-safe).
	 *
	 * @throws {ContentAccessError} With code INVALID_CONTENT_PATH on any rejected input.
	 */
	private static resolveContentPath(inputPath: string): ResolvedContentPath {
		const invalid = (reason: string): ContentAccessError =>
			new ContentAccessError(
				`Invalid content path: ${reason}.`,
				ContentAccessErrorCode.INVALID_CONTENT_PATH,
			);

		if (typeof inputPath !== "string") throw invalid("expected a string path");
		if (inputPath.includes("\0")) throw invalid("null bytes are not allowed");
		if (path.isAbsolute(inputPath) || path.win32.isAbsolute(inputPath))
			throw invalid("absolute paths are not allowed");

		const segments = inputPath
			.split(/[\\/]+/)
			.filter((segment) => segment.length > 0 && segment !== ".");

		if (segments.some((segment) => segment === ".."))
			throw invalid("parent references are not allowed");

		if (segments.length === 0 || segments.at(-1) !== "page.md") segments.push("page.md");

		const relativePath = segments.join("/");
		const absolutePath = path.resolve(this.CONTENT_PATH, relativePath);

		if (!this.isInside(this.CONTENT_PATH, absolutePath))
			throw invalid("the path escapes the content root");

		this.assertNoSymlinkEscape(absolutePath, invalid);

		return { absolutePath, relativePath };
	}

	/**
	 * Ensures that an existing target does not resolve, through symlinks,
	 * outside of CONTENT_PATH. Missing targets are left to the read step,
	 * which raises a clean CONTENT_NOT_FOUND error.
	 */
	private static assertNoSymlinkEscape(
		absolutePath: string,
		invalid: (reason: string) => ContentAccessError,
	): void {
		if (!fs.existsSync(absolutePath)) return;

		let realRoot: string;
		let realTarget: string;
		try {
			realRoot = fs.realpathSync(this.CONTENT_PATH);
			realTarget = fs.realpathSync(absolutePath);
		} catch {
			return;
		}

		if (!this.isInside(realRoot, realTarget)) {
			throw invalid("symlinks pointing outside the content root are not allowed");
		}
	}

	/** True when `target` is strictly inside `root` after normalization. */
	private static isInside(root: string, target: string): boolean {
		const rel = path.relative(root, target);
		return (
			rel.length > 0 && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
		);
	}

	/**
	 * Converts a raw filesystem error into a client-safe {@link ContentAccessError},
	 * embedding only the content-root-relative path. Raw errors may leak absolute
	 * server paths (e.g. ENOENT), so they are never propagated as-is.
	 */
	private static toContentAccessError(error: unknown, relativePath: string): ContentAccessError {
		if (error instanceof ContentAccessError) return error;

		const code =
			typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
		if (code === "ENOENT") {
			return new ContentAccessError(
				`Content not found: "${relativePath}".`,
				ContentAccessErrorCode.CONTENT_NOT_FOUND,
			);
		}

		return new ContentAccessError(
			`Unable to read content: "${relativePath}".`,
			ContentAccessErrorCode.CONTENT_READ_FAILED,
		);
	}
}

export const getContents = getContentsClass.getContents.bind(getContentsClass);
export const getContent = getContentsClass.getContent.bind(getContentsClass);
export const getMarkdown = getContentsClass.getMarkdown.bind(getContentsClass);
