import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { NavigationError, NavigationErrorCode } from "./navigationError.js";

/** A navigation item as served by the storage layer, faithful to its YAML source. */
export type NavItem = {
	id: string;
	title: string;
	slug: string;
	url: string;
	children: NavItem[] | null;
};

/** Raw item shape as it may appear in a YAML source, before validation. */
type RawNavItem = {
	title?: unknown;
	slug?: unknown;
	url?: unknown;
	children?: unknown;
};

/** Navigation names are also file names: only safe characters are allowed. */
const NAVIGATION_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/**
 * Serves named navigations declared as YAML files in the nav data directory
 * (one file per navigation: `<name>.yaml`).
 *
 * Security contract (mirrors {@link ./GetContents.ts}): raw filesystem and
 * parser errors are never propagated; messages only ever embed a validated,
 * namespaced navigation name — never a filesystem path or parser output.
 */
export class GetNavigation {
	private static readonly NAV_SOURCE_DIR = path.join(
		import.meta.dirname,
		"..",
		"..",
		"data",
		"nav",
	);

	/**
	 * Reads, parses and validates the YAML source of a named navigation.
	 *
	 * @param name - The navigation name, e.g. `"header"` for `header.yaml`.
	 * @returns {NavItem[]} The items in source order, with generated ids and
	 *          nested children when declared.
	 *
	 * @throws {NavigationError} NAVIGATION_NOT_FOUND when no source exists for
	 *         the name (unknown or invalid name); NAVIGATION_UNUSABLE when the
	 *         source exists but cannot be read or parsed.
	 */
	static getNavigation(name: string): NavItem[] {
		// The raw name is deliberately not echoed: it is not validated, and could
		// itself carry path-like content.
		if (typeof name !== "string" || !NAVIGATION_NAME_PATTERN.test(name)) {
			throw new NavigationError(
				"Navigation not found: the requested navigation name is invalid.",
				NavigationErrorCode.NAVIGATION_NOT_FOUND,
			);
		}

		const sourcePath = path.join(this.NAV_SOURCE_DIR, `${name}.yaml`);

		let rawSource: string;
		try {
			rawSource = fs.readFileSync(sourcePath, { encoding: "utf-8" });
		} catch (error) {
			if (this.isNotFound(error)) {
				throw new NavigationError(
					`Navigation not found: "${name}".`,
					NavigationErrorCode.NAVIGATION_NOT_FOUND,
				);
			}
			throw new NavigationError(
				`Navigation "${name}" is unusable: its source could not be read.`,
				NavigationErrorCode.NAVIGATION_UNUSABLE,
			);
		}

		let document: unknown;
		try {
			document = parseYaml(rawSource);
		} catch {
			throw new NavigationError(
				`Navigation "${name}" is unusable: its source could not be parsed.`,
				NavigationErrorCode.NAVIGATION_UNUSABLE,
			);
		}

		// An empty document declares no items; anything other than a list is malformed.
		if (document === null || document === undefined) return [];
		if (!Array.isArray(document)) {
			throw new NavigationError(
				`Navigation "${name}" is unusable: its source is not a list of items.`,
				NavigationErrorCode.NAVIGATION_UNUSABLE,
			);
		}

		return document.map((raw, index) => this.toNavItem(name, raw, index));
	}

	/** Maps one raw YAML entry to a {@link NavItem}, validating its required fields. */
	private static toNavItem(name: string, raw: unknown, index: number): NavItem {
		if (typeof raw !== "object" || raw === null) {
			throw this.unusableItem(name, index);
		}

		const { title, slug, url, children } = raw as RawNavItem;
		if (typeof title !== "string" || title.length === 0) throw this.unusableItem(name, index);
		if (typeof slug !== "string" || slug.length === 0) throw this.unusableItem(name, index);
		if (typeof url !== "string" || url.length === 0) throw this.unusableItem(name, index);

		let resolvedChildren: NavItem[] | null = null;
		if (children !== undefined && children !== null) {
			if (!Array.isArray(children)) throw this.unusableItem(name, index);
			resolvedChildren = children.map((child, childIndex) =>
				this.toNavItem(name, child, childIndex),
			);
		}

		return { id: this.buildId(slug, index), title, slug, url, children: resolvedChildren };
	}

	/**
	 * Derives a stable, readable id from the item slug (e.g. `/about` -> `about`),
	 * falling back to the item index for slugs with no identifier characters.
	 */
	private static buildId(slug: string, index: number): string {
		const slugified = slug.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
		return slugified.length > 0 ? slugified : `nav-item-${index}`;
	}

	private static unusableItem(name: string, index: number): NavigationError {
		return new NavigationError(
			`Navigation "${name}" is unusable: item ${index} is malformed.`,
			NavigationErrorCode.NAVIGATION_UNUSABLE,
		);
	}

	/** True for ENOENT / ENOTDIR filesystem errors, without inspecting their message. */
	private static isNotFound(error: unknown): boolean {
		const code =
			typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
		return code === "ENOENT" || code === "ENOTDIR";
	}
}

export const getNavigation = GetNavigation.getNavigation.bind(GetNavigation);
