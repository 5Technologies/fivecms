import { GraphQLError } from "graphql";
import { getContents, getContent, type Content } from "../lib/utils/getContents.js";
import { loadCatalog } from "../lib/utils/contentTranslations.js";
import { pageKeyOf } from "../lib/utils/maintainLocaleFiles.js";
import { ContentAccessError, ContentAccessErrorCode } from "../lib/utils/contentAccessError.js";
import { getNavigation, type NavItem } from "../lib/utils/getNavigation.js";
import { NavigationError, NavigationErrorCode } from "../lib/utils/navigationError.js";
import type { FiveElement, FiveMarkdown } from "../lib/utils/parseMarkdown.js";
import {
	updateRecordedTranslation,
	type UpdatedTranslationEntry,
} from "../lib/utils/translationEditing.js";
import {
	TranslationEditingError,
	TranslationEditingErrorCode,
} from "../lib/utils/translationEditingError.js";
import { jsonScalar } from "./scalars/jsonScalar.js";
import { acceptLanguageOf, resolveLocale, UnsupportedLocaleError } from "./localeResolution.js";
import {
	assertEditingTokenPresented,
	EditingAccessError,
	EditingAccessErrorCode,
	editingEnabled,
} from "./editingAccess.js";
import { localeFromSiteLocale } from "./siteLocale.js";

/** A component payload carrying the remaining resolver depth for nested children. */
type ResolvableComponent = FiveMarkdown & { _resolverDepth?: number };

/** Maps storage-layer error codes to stable GraphQL client-facing error codes. */
const GRAPHQL_ERROR_CODE: Record<ContentAccessErrorCode, string> = {
	[ContentAccessErrorCode.INVALID_CONTENT_PATH]: "BAD_USER_INPUT",
	[ContentAccessErrorCode.CONTENT_NOT_FOUND]: "NOT_FOUND",
	[ContentAccessErrorCode.CONTENT_READ_FAILED]: "INTERNAL_SERVER_ERROR",
};

/** Maps navigation-layer error codes to stable GraphQL client-facing error codes. */
const NAV_GRAPHQL_ERROR_CODE: Record<NavigationErrorCode, string> = {
	[NavigationErrorCode.NAVIGATION_NOT_FOUND]: "NOT_FOUND",
	[NavigationErrorCode.NAVIGATION_UNUSABLE]: "INTERNAL_SERVER_ERROR",
};

/** Maps translation-editing error codes to stable GraphQL client-facing codes. */
const EDITING_GRAPHQL_ERROR_CODE: Record<TranslationEditingErrorCode, string> = {
	[TranslationEditingErrorCode.MSGID_NOT_RECORDED]: "BAD_USER_INPUT",
	[TranslationEditingErrorCode.LOCALE_FILE_IO_FAILED]: "INTERNAL_SERVER_ERROR",
};

/** Maps editing-access refusals to stable GraphQL client-facing codes. */
const EDITING_ACCESS_GRAPHQL_ERROR_CODE: Record<EditingAccessErrorCode, string> = {
	[EditingAccessErrorCode.TOKEN_MISSING]: "UNAUTHENTICATED",
	[EditingAccessErrorCode.TOKEN_INVALID]: "UNAUTHENTICATED",
};

/**
 * Translates a storage-layer error into a clean {@link GraphQLError}.
 * Messages are already sanitized upstream: they never contain absolute
 * filesystem paths or raw parser output.
 */
function toGraphQLError(error: unknown): GraphQLError {
	if (error instanceof ContentAccessError) {
		return new GraphQLError(error.message, {
			extensions: { code: GRAPHQL_ERROR_CODE[error.code] },
		});
	}

	if (error instanceof UnsupportedLocaleError) {
		return new GraphQLError(error.message, { extensions: { code: "BAD_USER_INPUT" } });
	}

	if (error instanceof NavigationError) {
		return new GraphQLError(error.message, {
			extensions: { code: NAV_GRAPHQL_ERROR_CODE[error.code] },
		});
	}

	if (error instanceof TranslationEditingError) {
		return new GraphQLError(error.message, {
			extensions: { code: EDITING_GRAPHQL_ERROR_CODE[error.code] },
		});
	}

	if (error instanceof EditingAccessError) {
		return new GraphQLError(error.message, {
			extensions: { code: EDITING_ACCESS_GRAPHQL_ERROR_CODE[error.code] },
		});
	}

	return new GraphQLError("Unexpected error while resolving content.", {
		extensions: { code: "INTERNAL_SERVER_ERROR" },
	});
}

/** The pinned arguments of the updateTranslation mutation (slice 2B). */
type UpdateTranslationArgs = {
	path: string;
	locale: string;
	msgid: string;
	msgstr: string;
};

/**
 * The guarded translation edit (features/content-translation-editing.feature,
 * slice 2B). Its order IS the security contract: the token is checked first,
 * before anything is read or written; then the page through the validated read
 * path (unknown pages fail NOT_FOUND naming the page, never a filesystem
 * path); then the recorded-msgid rule on the TARGET locale file. An unconfigured
 * enum locale is normally rejected by graphql-js variable coercion; the
 * {@link localeFromSiteLocale} guard is the defense in depth for the
 * placeholder case, mirroring the read side.
 */
const mutationResolvers = {
	updateTranslation(
		_: unknown,
		{ path, locale: localeEnumValue, msgid, msgstr }: UpdateTranslationArgs,
		context: unknown,
	): UpdatedTranslationEntry {
		try {
			assertEditingTokenPresented(context);

			const locale = localeFromSiteLocale(localeEnumValue);
			if (locale === undefined) throw new UnsupportedLocaleError(localeEnumValue);

			// getContent validates the path (traversal, symlink escape) and proves
			// the page exists; its relative path yields the maintenance page key.
			const content = getContent(path);
			return updateRecordedTranslation(pageKeyOf(content.path), locale, msgid, msgstr);
		} catch (error) {
			throw toGraphQLError(error);
		}
	},
};

/**
 * Implementations of the Graphql queries, used by Apollo.
 * This call inner systems to gather content.
 * The `Mutation` resolvers are exported only when the editing token was
 * configured at startup - the same gate that puts the mutation SDL in the
 * schema (src/graphql/schemas.ts), so schema and resolvers never disagree.
 */
export const resolvers = {
	JSON: jsonScalar,
	Content: {
		/**
		 * Storage returns the whole gray-matter result (TK-5 contract); only its
		 * `data` mapping may reach the client (TK-12 contract): the raw body,
		 * `orig` and the other wrapper keys must never leak through `frontmatter`.
		 */
		frontmatter(content: Content): Record<string, unknown> | null {
			return content.frontmatter?.data ?? null;
		},
	},
	Element: {
		__resolveType(obj: FiveElement): string | null {
			if ("heading" in obj) return "FiveHeadingElement";
			if ("paragraph" in obj) return "FiveParagraphElement";
			if ("listItem" in obj) return "FiveListItemElement";
			return null;
		},
	},
	Component: {
		children: (parent: ResolvableComponent, { depth = 3 }: { depth?: number }) => {
			if (depth <= 0 || !parent.children) return null;

			return parent.children.map((child): ResolvableComponent => ({
				...child,
				_resolverDepth: depth - 1,
			}));
		},
	},
	Query: {
		contents(_: unknown): Content[] {
			return getContents();
		},
		/**
		 * The localized content read (features/content-translations.feature,
		 * slices 1-3): the locale is resolved from the explicit argument, the
		 * request's Accept-Language header, or the default locale. The page x
		 * locale catalog is threaded through the read pipeline (slice 3, frozen
		 * contract): it translates the section mdast before stringify +
		 * projection, so `rawSection` and `elements` are two views of one
		 * translated tree; the verbatim rawMarkdown is served untouched
		 * whatever the locale.
		 */
		content(
			_: unknown,
			{ path, locale: localeArg }: { path: string; locale?: string },
			context?: unknown,
		): Content {
			try {
				const locale = resolveLocale(localeArg, acceptLanguageOf(context));
				if (locale === null) return getContent(path);
				return getContent(path, (pageKey) => loadCatalog(pageKey, locale));
			} catch (error) {
				throw toGraphQLError(error);
			}
		},
		nav(_: unknown, { name }: { name: string }): NavItem[] {
			try {
				return getNavigation(name);
			} catch (error) {
				throw toGraphQLError(error);
			}
		},
	},
	...(editingEnabled() ? { Mutation: mutationResolvers } : {}),
};

/*
query ExampleQuery($path: String!) {
  content(path: $path) {
    sections {
      ...ComponentFields
      children(depth: 3) {
        ...ComponentFields
      }
    }
  }
}

fragment ComponentFields on Component {
  ComponentName
  rawSection
  elements {
    ... on FiveHeadingElement {
      heading {
        level
        text
      }
    }
    ... on FiveParagraphElement {
      paragraph
    }
  }
}
*/
