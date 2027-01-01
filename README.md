# FIVECMS

**A flat-file CMS designed to be as flexible as possible.**

## Quick overview

[See more about the principles](docs/PRINCIPLES.md)

[See the branch workflow](docs/WORKFLOW.md) (`feature → staging → main`, green CI required at every merge)

This project is a core of a CMS. It is designed to be as flexible as possible.

The idea is simple: `src/data` contains three core folders:

- `content`
- `locales`
- `nav`

They are copied into the runtime image and served with GraphQL.

### Content

It contains all pages, posts, etc. in a custom flavor markdown.

A typical structure looks like this :

```
content
├── about
│   └── page.md
├── blog
│   ├── page.md
│   ├── post-1
│   │   └── page.md
│   └── post-2
│       └── page.md
└── page.md
```

If you want to create a new page, you just have to create a new folder with a page.md file inside.
The page.md file is a markdown file with a front matter support.

### Locales

It contains all translations in a po file.
It is a mirror of the content folder structure.

The configured locales come from the `FIVECMS_LOCALES` environment variable,
a comma-separated list (e.g. `en,fr,cs`); the first declared locale is the
default. The GraphQL `content` query takes an optional `locale: SiteLocale`
(the set is built from `FIVECMS_LOCALES` at startup) and serves the structured
view with the recorded translations applied.

Translations replace whole content blocks in the markdown tree before a section
is served, so a `msgstr` containing markdown-significant characters arrives
escaped literally in `rawSection`, never injected as markdown syntax.

```
locales
├── about
│   ├── en.po
│   └── fr.po
├── blog
│   ├── en.po
│   ├── fr.po
│   ├── post-1
│   │   ├── en.po
│   │   └── fr.po
│   └── post-2
│       ├── en.po
│       └── fr.po
├── en.po
└── fr.po
```

If you want to create a new language, you need to create a new file inside each folder with the language code as the file name (eg: es.po, cs.po, etc.)

### Graphql

Graphql is a query language for APIs and a runtime for fulfilling those queries with your existing data.
And it's a mature technology, used by many companies like Facebook, Netflix, etc.
It can be implemented in a lot of languages, and it's easy to learn.

### Behavioral specifications (Gherkin)

`features/` holds the site's living behavioral documentation: one `.feature`
file per business capability, written in Gherkin (English), following the
style of `features/nav.feature` (feature description, `Rule:` groups, declarative
steps, sanitized error contracts).

| File                                         | Capability                                                          |
| -------------------------------------------- | ------------------------------------------------------------------- |
| `features/nav.feature`                       | `nav` query (source of the nav integration tests)                   |
| `features/content-page.feature`              | `content(path:)` — fetching a single page                           |
| `features/content-pages.feature`             | `contents` — listing every page                                     |
| `features/content-raw-markdown.feature`      | `Content.rawMarkdown`                                               |
| `features/content-frontmatter.feature`       | `Content.frontmatter` (JSON scalar contract)                        |
| `features/content-sections.feature`          | `Content.sections` (component markers)                              |
| `features/content-nested-components.feature` | `Component.children(depth:)`                                        |
| `features/content-elements.feature`          | `union Element` (typed heading/paragraph)                           |
| `features/page-seo.feature`                  | structured `Page` + SEO — target, not yet implemented               |
| `features/content-translations.feature`      | locale `.po` reads (slice 1) — `updateTranslation` target (slice 2) |

Naming: kebab-case, domain prefix mirroring the API field the capability serves
(`content-*`, `page-*`). Tags: one domain tag per file (`@content`, `@page`,
`@nav`), `@smoke` on each nominal scenario, `@target` on specifications of
behavior that is not implemented yet (their files also carry an explicit
"NOT YET IMPLEMENTED" header comment).

Status: feature files are documentation only — CI does not execute them and no
step definitions exist. Behavior is covered by the unit/integration suites
(CEO decision, TK-38: no E2E run of these specs). Running them with cucumber-js
remains an open decision (TK-18 audit item M5); until then keep the feature
files and the tests in sync manually.

## CI/CD

GitHub Actions (`.github/workflows/`) enforces the flow described in [docs/WORKFLOW.md](docs/WORKFLOW.md):

- `Dockerfile` and `docker-compose.yml` — multi-stage `dependencies`, `build`, `test`, and `runtime`
  targets. The runtime image contains only production dependencies, runs as the non-root `node`
  user, and exposes port 4000. Compose persists the complete runtime data tree in `fivecms-data`
  and keeps the existing `fivecms-locales` volume mounted at `/app/dist/data/locales`.
- `ci.yml` — lint, format check, type-check, unit tests (Node 22.x and 24.x matrix), build, BDD,
  audit, and lock guards on every push and pull request targeting `main` or `staging`. The Docker
  job also builds the `build` and `test` targets, runs unit tests inside the test image, validates
  Compose, checks the non-destructive data initializer, and smoke-tests the runtime with its
  GraphQL healthcheck plus `scripts/smoke-runtime.mjs` for both `/` and `/graphql` and
  `scripts/smoke-data-tree.mjs` for content, navigation, and locales. A red pipeline blocks
  merges and promotion. The example queries below are smoke-tested against the schema
  (`src/graphql/__tests__/readmeExamples.test.ts`): the documentation cannot drift from the API
  unnoticed.
- `promote-staging-to-main.yml` — once `CI` is green for the exact current `staging` SHA, promotes
  the exact content of `staging` onto `main` as a single clean `chore(release):` commit. Manual
  dispatch requires the same green-CI proof. An empty `git diff main staging` means nothing to do;
  stale runs are skipped and main updates are fast-forward-only.
- `cleanup-merged-branches.yml` — after a successful promotion, deletes work branches whose content
  is already carried by `staging` or `main` (content comparison — squash delivery does not preserve
  ancestry) or whose pull request was merged. Branches with open PRs or undelivered content are
  never touched.

The three workflows have distinct responsibilities: CI validates changes, promotion releases the
exact content of a green `staging` run, and cleanup deletes only delivered work branches. Their
shared checkout and content-comparison safeguards are intentional, not duplicate deployment logic.

## Installation

```bash
npm ci
```

`npm ci` is used instead of npm install to ensure that the exact versions of the dependencies are installed as specified in the package-lock.json file. This is important for ensuring that the application runs consistently across different environments.

## Docker deployment

```bash
docker compose up --build
```

The Compose service listens on `http://localhost:4000/`. The standalone Apollo server handles
GraphQL at both `/` and `/graphql`; these are not separate routes. See [Usage](#usage) for the
exact browser and curl behavior.

Set `FIVECMS_LOCALES` and `FIVECMS_EDITING_TOKEN` through the environment or a local, git-ignored
`.env` file; no secret is stored in the Compose file. The runtime image contains the complete
`src/data` tree because `npm run build` copies it into `dist/data`. Compose now persists that whole
tree in the `fivecms-data` volume at `/app/dist/data`, including `content`, `nav`, and `locales`.
The existing `fivecms-locales` volume remains mounted at `/app/dist/data/locales`, so current
translation data keeps its volume and upgrade path.

On the first initialization, the one-shot `data-init` service copies missing files from the image
into `fivecms-data`. It never overwrites an existing file: a fresh data volume receives the image's
content and navigation, while an existing `fivecms-locales` volume keeps its `.po` files. The
`.fivecms-data-initialized` marker prevents later starts from reseeding files or restoring deleted
ones. The initializer is only a volume-setup helper; the `fivecms` application still runs as the
non-root `node` user.

Content and navigation in an already initialized `fivecms-data` volume are persistent across image
upgrades and are not automatically replaced by a new image. To adopt new image content or
navigation, explicitly review and migrate the data volume; do not expect an upgrade to overwrite
it. No locale migration or deletion is performed by this change.

`docker compose down` stops the service and preserves both volumes. `docker compose down -v`
deletes both volumes, so never use the `-v` form on a deployment containing real data.

### Rollback

Stop the service with `docker compose down` without `-v`, deploy the previous known-good image or
commit through the normal release process, and run `docker compose up --build --force-recreate`.
Retain both volumes during rollback. The previous Compose configuration can continue using
`fivecms-locales` and its image-provided content/navigation; the new `fivecms-data` volume is simply
not mounted by that older configuration and is not deleted. If a full data restore is needed,
restore a pre-migration snapshot of content, locales, and navigation together rather than deleting
a volume.
This change does not bump the package version; versioning remains an explicit release decision.

## Requirements & troubleshooting

- Always run `npm ci` after a `git pull`: dependencies change between releases
  (e.g. `fast-check` was added as a dev dependency in slice 3), and a stale
  `node_modules` is the top cause of local build failures.
- `npm run build` starts with `tsc --noEmit` over both source and tests, so it
  needs the full devDependencies — never install with `--omit=dev` to build.
- `npm run dev` (tsx) does no type-check: a stale install first surfaces at
  build time, missing imports cascading into unrelated type errors.

## Usage

```bash
npm run build
```

It will generate all graphql schemas and prepare it to be resolved by the server.

```bash
npm run start
```

It will launch the graphql server on port 4000.

```bash
npm run build.start
```

It will build and launch the graphql server on port 4000.

The standalone Apollo server handles both `http://localhost:4000/` and
`http://localhost:4000/graphql`; it does not define a separate website at `/`. A browser-like
request with `Accept: text/html` receives Apollo's landing page at either URL (Apollo Sandbox with
the current default configuration). Loading that landing page requires access to Apollo's CDN; an
HTML response is therefore expected, not a routing defect.

For deterministic API access, send a JSON POST with an explicit content type, for example:

```bash
curl -sS http://localhost:4000/graphql \
  -H 'content-type: application/json' \
  --data '{"query":"{ __typename }"}'
```

A default curl GET (`Accept: */*`, no content type) is rejected by Apollo's CSRF prevention with
HTTP 400. The same JSON query works at `/` and `/graphql`. To run the regression smoke check against
a running server:

```bash
node scripts/smoke-runtime.mjs http://localhost:4000
```

### Environment variables

The app is configured through environment variables. The quickest start is a
local `.env` file: copy the documented sample and edit it.

```bash
cp .env.example .env
```

| Variable                | Required | Meaning                                                                                                                                                                                                                     |
| ----------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FIVECMS_LOCALES`       | no       | Comma-separated locale codes served by the site (e.g. `en,fr,cs`). The first declared locale is the default. Unset: no locale is configured and content queries serve the source text.                                      |
| `FIVECMS_LOCALES_ROOT`  | no       | Explicit root of the runtime locales tree (the maintained `.po` files). Unset or blank: the default `<content root>/../locales`, byte-identical to the historical resolution. See "Locale persistence at deployment" below. |
| `FIVECMS_EDITING_TOKEN` | no       | Secret exposing the `updateTranslation` mutation. Unset or empty: the mutation is not in the schema at all. Set: requests must present it in the `x-editing-token` header.                                                  |

Reading precedence for a content query: explicit `locale` argument, then the
request's `Accept-Language` header matched against the configured locales,
then the default (first) locale.

`.env` is git-ignored — keep it that way. `FIVECMS_LOCALES` and
`FIVECMS_EDITING_TOKEN` are captured once at startup, when the GraphQL schema
is built, so a change only applies after a restart. `FIVECMS_LOCALES_ROOT` is
read at every locale resolution, so it takes effect immediately. Values
already exported in the real environment take precedence over the file (CI
and deployments keep the last word).

### Locale persistence at deployment

Where the live `.po` tree lives, who rewrites it, and when:

- **Resolution.** Every locale-file access — startup maintenance, translated
  reads and editing writes — resolves the tree root through the single
  function `localesRoot()` (`src/lib/utils/contentTranslations.ts`):
  `FIVECMS_LOCALES_ROOT` when set (absolute, or relative to the working
  directory), otherwise the default `<content root>/../locales`. Unset:
  byte-identical to the historical resolution, zero observable change.
- **Default layout at deployment.** `npm run build` copies `src/data` into
  the gitignored `dist/data` artifact; `node dist/index.js` therefore
  maintains `dist/data/content` and `dist/data/locales` and reads navigation
  from `dist/data/nav`. `npm run dev` works directly on `src/data`.
- **Rewrites.** The startup maintenance pass
  (`runStartupLocaleMaintenance`) brings the locale tree in step with the
  content at EVERY start: new page strings are added, page-removed strings
  lose their whole entry, and locale files of removed pages are deleted.
  Hand-typed msgstr and the `#` comments of kept entries survive; the
  `updateTranslation` mutation (editing gate) also writes.
- **Persistence convention.** Outside Compose, `dist/` is a build artifact:
  every `npm run build` re-seeds `dist/data` from the `src/data` samples, and
  maintenance churns the tree's mtimes at each start (content-based backups
  only). For Compose deployments, keep using the persistent `fivecms-data` and
  `fivecms-locales` volumes instead of rebuilding `dist` inside the running
  container. `FIVECMS_LOCALES_ROOT` still selects the maintained locale tree;
  back up both data trees (a plain `cp -a` snapshot) before any migration or
  major deploy.
- **Pre-migration review.** Any change that rewrites msgids must be reviewed
  on a SNAPSHOT of the live locales tree first, through the dry-run CLI — it
  runs the exact maintenance logic but never writes, never creates, never
  deletes:

  ```bash
  FIVECMS_LOCALES=en,fr \
    node scripts/maintain-locales-dry-run.mjs --locales <copy locales root> --content <copy content root>
  ```

  It prints the per-file decisions (created / unchanged / updated / deleted,
  with the msgids that would be migrated, dropped, added or kept) and the
  final counters (`migrated N across F file(s)`, `would-drop M`); exit is 0
  even when entries would drop. Today nothing migrates (the msgid
  computation is still flat): `migrated 0 across 0 file(s)` is the pinned
  baseline the emphasis-markers migration must move.

### Example of queries

Each element exposes its flattened `text`/`paragraph`, the canonical Markdown projection `markdownText`, and `marks` with code-point offsets into the flattened text (`start` inclusive, `end` exclusive). For example:

```json
{
	"heading": {
		"text": "Ship carefully, ship fast",
		"markdownText": "Ship *carefully*, ship **fast**",
		"marks": [
			{ "style": "emphasis", "start": 5, "end": 14 },
			{ "style": "strong", "start": 21, "end": 25 }
		]
	}
}
```

Gather all content from all page.md:

```graphql
query ExampleQuery {
	contents {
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
				markdownText
				marks {
					style
					start
					end
				}
			}
		}
		... on FiveParagraphElement {
			paragraph
			markdownText
			marks {
				style
				start
				end
			}
		}
		... on FiveListItemElement {
			listItem {
				listKind
				position
				text
				markdownText
				marks {
					style
					start
					end
				}
				nestedItems {
					listItem {
						listKind
						position
						text
						markdownText
						marks {
							style
							start
							end
						}
					}
				}
			}
		}
	}
}
```

Gather all content from a specified page.md:

```graphql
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
				markdownText
				marks {
					style
					start
					end
				}
			}
		}
		... on FiveParagraphElement {
			paragraph
			markdownText
			marks {
				style
				start
				end
			}
		}
		... on FiveListItemElement {
			listItem {
				listKind
				position
				text
				markdownText
				marks {
					style
					start
					end
				}
				nestedItems {
					listItem {
						listKind
						position
						text
						markdownText
						marks {
							style
							start
							end
						}
					}
				}
			}
		}
	}
}
```

Gather a page with its translations applied for a configured locale (here the
app runs with `FIVECMS_LOCALES=en,fr,cs`, so `en`, `fr` and `cs` are the
`SiteLocale` enum values built at startup):

```graphql
query PageInFrench($path: String!) {
	content(path: $path, locale: fr) {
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
				markdownText
				marks {
					style
					start
					end
				}
			}
		}
		... on FiveParagraphElement {
			paragraph
			markdownText
			marks {
				style
				start
				end
			}
		}
		... on FiveListItemElement {
			listItem {
				listKind
				position
				text
				markdownText
				marks {
					style
					start
					end
				}
				nestedItems {
					listItem {
						listKind
						position
						text
						markdownText
						marks {
							style
							start
							end
						}
					}
				}
			}
		}
	}
}
```

Without an explicit `locale`, the reader's `Accept-Language` header picks the
translation when it matches a configured locale; otherwise the default (first)
locale serves. A locale outside `FIVECMS_LOCALES` is rejected by the schema
itself, with a sanitized error naming the rejected value.
