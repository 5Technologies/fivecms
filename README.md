# FIVECMS

**A flat-file CMS designed to be as flexible as possible.**

## Quick overview

[See more about the principles](docs/PRINCIPLES.md)

[See the branch workflow](docs/WORKFLOW.md) (`feature → staging → main`, green CI required at every merge)

This project is a core of a CMS. It is designed to be as flexible as possible.

The idea is simple you have 2 core folders inside the src/data directory :

- content
- locales

And it will be served with Graphql.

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

`features/nav.feature` is a Gherkin specification of the `nav` GraphQL query:
it documents the expected navigation behaviour in plain language and was the
source of the `nav` integration tests (`src/graphql/__tests__/nav.integration.test.ts`).

Status: the feature file is documentation only — CI does not execute it.
Running it with cucumber-js is an open decision (TK-18 audit item M5) and will be
added to CI only once that decision is made; until then keep the feature file and
the nav integration tests in sync manually.

## CI/CD

GitHub Actions (`.github/workflows/`) enforces the flow described in [docs/WORKFLOW.md](docs/WORKFLOW.md):

- `ci.yml` — lint, format check, type-check, unit tests (Node 22.x and 24.x matrix) and build on
  every push and pull request targeting `main` or `staging`. A red pipeline blocks merges and
  promotion.
- `promote-staging-to-main.yml` — once `CI` is green on `staging`, promotes the exact content of
  `staging` onto `main` as a single clean `chore(release):` commit. Idempotent by content
  comparison (`git diff main staging` empty means nothing to do); never force-pushes.
- `cleanup-merged-branches.yml` — after a successful promotion, deletes work branches whose pull
  request into `staging` or `main` was merged. Branches with open PRs or without a merged PR are
  never touched.

## Installation

```bash
npm ci
```

`npm ci` is used instead of npm install to ensure that the exact versions of the dependencies are installed as specified in the package-lock.json file. This is important for ensuring that the application runs consistently across different environments.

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

Then you can access the graphql playground at http://localhost:4000/graphql

### Example of queries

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
			}
		}
		... on FiveParagraphElement {
			paragraph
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
			}
		}
		... on FiveParagraphElement {
			paragraph
		}
	}
}
```
