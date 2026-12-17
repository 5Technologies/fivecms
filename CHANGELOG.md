# Changelog

All notable changes to FiveCMS are documented in this file, newest first, grouped by delivered
slice. Entries are appended at each `staging` → `main` promotion (COL decision 2026-12-13).

Versioning: the `package.json` version moves only on explicit release decisions — slices never
bump semver on their own (frozen contract, slice 3). Current version: **26.2.1**.

## [26.2.1] — 2026-12-13

### Ops prerequisites — emphasis-chain phase 2 (2026-12-17, TK-97)

#### Added

- `FIVECMS_LOCALES_ROOT`: explicit configuration of the runtime locales-tree root, resolved
  by the single `localesRoot()` seam every locale access already uses (maintenance, reads,
  editing writes). Unset or blank: the historical `<content root>/../locales` resolution,
  byte-identical, zero observable change. README "Locale persistence at deployment"
  documents the persistence convention (live `.po` trees belong on a persistent data root,
  not in the build-rewritten `dist/data` artifact).
- `dryRun` option on `maintainLocaleFiles` (the maintenance pass itself — never a fork of
  its logic): computes and reports every decision, performs zero writes, and returns the
  per-file outcomes (created / unchanged / updated / deleted; msgids migrated, dropped,
  added, kept) plus the counters `migrated N across F file(s)` and `would-drop M`. The
  `migrated` list is the seam the phase-2 msgid migration plugs into; it stays empty today.
- `scripts/maintain-locales-dry-run.mjs`: ops CLI over that same seam —
  `node scripts/maintain-locales-dry-run.mjs --locales <copy> --content <copy>`,
  never writes, exits 0 even with drops. Design: TK-97 doc "danny-data-root-dry-run".

### CI — emphasis-chain wiring (2026-12-17, TK-96)

#### Added

- CI jobs `BDD @coherence` (gating), `BDD @emphasis (observatory)` (non-gating `continue-on-error`
  until the phase-4 merge deletes that line) and `Spec lock guard (sha256)`
  (`scripts/lock-guard.mjs` + `scripts/emphasis-lock-manifest.json` pin the frozen @coherence
  scenario blocks, the two step files, `cucumber.json` and both `.feature` files of the
  emphasis-markers chain at manifest head `e16d3c6`).
- `Verify` now type-checks `features/step_definitions/*.steps.ts` explicitly with strict
  nodenext settings (O3 gap: `tsconfig.json` covers only `src`). Design and arming procedure:
  TK-96 doc "chris-ci-wiring-emphasis".

### Docs — environment hygiene (2026-12-15)

#### Added

- README "Requirements & troubleshooting": always `npm ci` after a `git pull`; `npm run build`
  type-checks source and tests and requires full devDependencies (never `--omit=dev`);
  `npm run dev` (tsx) does no type-check. Prevention for the stale-`node_modules` incident
  (TK-73): no repository defect — the missing `fast-check` dev dependency cascaded into 33 TS
  errors on a local pre-slice-3 install.

### Slice 3 — rawSection/elements translation coherence (2026-12-13)

_Frozen contract `arbitrage-rawsection-coherence` (TK-73); implementation D hardened form (a),
revalidated by Thomas (TK-81)._

#### Added

- `translateMdastNodes(nodes, catalog)`: pure exported mdast→mdast translation seam
  (`src/lib/utils/mdastTranslation.ts`, re-exported from `contentTranslations.ts`). Only blocks
  that already project losslessly are replaced (heading/paragraph/list item with a single text
  child), looked up by `nodeText(block).trim()` — the maintenance pass extractor, so msgids never
  drift. Zero input mutation, zero new runtime dependency.
- Shared `componentMarkers` module (`isComponentMarker`), now used by both the locale maintenance
  pass and the translation pass.
- Frozen `@coherence` scenarios in `features/content-translations.feature`, executable with
  cucumber-js (`npm run test:bdd`), plus unit, integration and property tests (P1 two-view
  coherence, P2 fallback keeps source in both views, P3 idempotence, P4 markdown skeleton) —
  `fast-check` added as a dev dependency only.
- CI smoke test: every `graphql` example block in the README is validated against the assembled
  schema (`src/graphql/__tests__/readmeExamples.test.ts`), so documentation cannot drift from the
  API unnoticed.
- `CHANGELOG.md` (this file), maintained at each promotion.

#### Fixed

- `rawSection` and `elements` now derive from one translated mdast tree, catalogued and translated
  before stringify + projection. The whole-page `split/join` post-processing
  (`applyTranslations`/`translateRawSection`) is gone, and with it its four defect families:
  word-boundary false positives (`Fast` → `Rapide` no longer corrupts `Fastest`), cross-section
  catalog contamination, msgid→msgstr chaining (`Install→Run→Lancer`) and markdown-syntax
  injection by `msgstr`.
- A `msgstr` with markdown-significant characters arrives escaped literally in `rawSection`,
  never injected as syntax. `rawMarkdown` stays byte-for-byte verbatim in every locale.

#### Changed

- README GraphQL examples now include the `... on FiveListItemElement` fragment (outdated since
  #24) and document the msgstr escaping rule.

### Slice 2B — guarded `updateTranslation` editing mutation (2026-12-12)

#### Added

- `updateTranslation` mutation, present in the schema only when `FIVECMS_EDITING_TOKEN` is
  configured at startup; requests must present the token in the `x-editing-token` header. Without
  the token the mutation does not exist and requests die at validation, never on a runtime guard.

### Slice 2A — list items in the Element union (#24, 2026-12-12)

#### Added

- `FiveListItemElement` / `ListItemElement` / `ListItemKind` vocabulary: list items are served in
  `elements` with their kind, 1-based position, text and recursive `nestedItems`; one msgid per
  item, nested ones included, recorded by the maintenance pass.

### Slice 1 — translated content by locale (#23, 2026-12-12)

#### Added

- `content(path:, locale: SiteLocale)` serves the structured view with recorded `.po`
  translations; `SiteLocale` is built at startup from `FIVECMS_LOCALES` (first declared locale is
  the default); without an explicit locale the reader's `Accept-Language` header is matched, then
  the default serves. A locale outside the configured set is rejected by the schema with a
  sanitized error naming the rejected value.
- `rawMarkdown` is served byte-for-byte verbatim whatever the requested locale.

### Configuration and startup (2026-12-12)

#### Added

- `FIVECMS_*` environment variables documented (`docs` + README table) and loaded at startup from
  a git-ignored local `.env` file; real environment values keep precedence over the file.

### Locale files maintenance (#21, 2026-12-11)

#### Added

- Startup maintenance pass: `.po` files are created and updated from the content tree (one msgid
  per losslessly-projecting block), mirroring the content folder structure for every configured
  locale.

### Gherkin living documentation (#20, 2026-12-10)

#### Added

- `features/` behavioral specifications: one `.feature` file per content capability, English
  Gherkin, domain tags and sanitized error contracts.

## Delivery pipeline background

- 2026-12-12 — autonomous rebase + squash + direct push onto `staging` adopted as the default
  delivery path (CEO decisions TK-29/TK-71); documented in `docs/WORKFLOW.md`.
- 2026-12-09 — `promote-staging-to-main.yml` (content-comparison idempotent squash promotion,
  gated on green CI) and `cleanup-merged-branches.yml` automate `main` and branch hygiene.
- 2026-12-06 → 2026-12-09 — GitHub Actions CI (lint, format, type-check, unit tests with coverage
  on Node 22.x/24.x, build, production `npm audit` gate) wired up.
