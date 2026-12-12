import { GraphQLError } from "graphql";
import { getContents, getContent, type Content } from "../lib/utils/getContents.js";
import { applyTranslations, loadCatalog, pageKeyOf } from "../lib/utils/contentTranslations.js";
import { ContentAccessError, ContentAccessErrorCode } from "../lib/utils/contentAccessError.js";
import { getNavigation, type NavItem } from "../lib/utils/getNavigation.js";
import { NavigationError, NavigationErrorCode } from "../lib/utils/navigationError.js";
import type { FiveElement, FiveMarkdown } from "../lib/utils/parseMarkdown.js";
import { jsonScalar } from "./scalars/jsonScalar.js";
import { acceptLanguageOf, resolveLocale, UnsupportedLocaleError } from "./localeResolution.js";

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

	return new GraphQLError("Unexpected error while resolving content.", {
		extensions: { code: "INTERNAL_SERVER_ERROR" },
	});
}

/**
 * Implementations of the Graphql queries, used by Apollo.
 * This call inner systems to gather content.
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
		 * slice 1): the locale is resolved from the explicit argument, the
		 * request's Accept-Language header, or the default locale; only the
		 * structured view gets the recorded translations applied, and the
		 * verbatim rawMarkdown is served untouched whatever the locale.
		 */
		content(
			_: unknown,
			{ path, locale: localeArg }: { path: string; locale?: string },
			context?: unknown,
		): Content {
			try {
				const locale = resolveLocale(localeArg, acceptLanguageOf(context));
				const content = getContent(path);
				if (locale === null) return content;
				return applyTranslations(content, loadCatalog(pageKeyOf(content.path), locale));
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
