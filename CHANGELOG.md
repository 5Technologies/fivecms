# Changelog

All notable changes to FiveCMS are documented in this file, newest first, grouped by delivered
slice. Entries are appended at each `staging` → `main` promotion (COL decision 2026-12-13).

Versioning: the `package.json` version moves only on explicit release decisions — slices never
bump semver on their own (frozen contract, slice 3). Current version: **26.5.0**.

## [26.5.0] — 2026-12-31 — additive markdownText projection (TK-123)

#### Added

- Non-null `markdownText` on heading, paragraph, and list-item elements, serialized canonically
  from the same source or translated mdast tree while preserving flat `text`/`paragraph`, `marks`,
  `nodeText`, `blockMsgid`, and the Element union.
- Vitest/Apollo integration coverage and the standalone TK-127 Cucumber specification; Cucumber
  remains non-gating and CI/lock manifests are unchanged.

#### Deploy and rollback notes

- Deploy the updated schema and parser together; existing clients can continue using the flat
  fields, and no locale or content-data migration is required.
- Roll back to the previous known-good commit or image if the additive field causes a compatibility
  issue; no data rollback is needed.

## [Unreleased] — Docker-based CI/CD and persistent data (TK-119/TK-121)

#### Added

- Multi-stage `Dockerfile` with dependency-cached `build` and `test` targets and a non-root,
  production-dependency `runtime` image.
- `docker-compose.yml` with port 4000, the complete persistent `fivecms-data` tree, and the existing
  `fivecms-locales` volume preserved at `/app/dist/data/locales`.
- A one-time, non-destructive data initializer that seeds missing image content/navigation without
  overwriting existing locale files, plus data-tree and initializer regression checks in `CI`.
- Docker target builds, containerized unit tests, Compose validation, and a runtime GraphQL
  healthcheck in `CI`.
- Exact-SHA green-CI verification for automatic and manually dispatched staging-to-main promotion;
  stale runs are skipped and main updates remain fast-forward-only.

#### Deploy and rollback notes

- Start with `docker compose up --build`; `docker compose down` preserves `fivecms-data` and
  `fivecms-locales`, while `docker compose down -v` deletes real data and must not be used on a live
  deployment.
- Roll back by stopping without `-v`, deploying the previous known-good image or commit through the
  normal release process, and recreating the Compose service. Retain both volumes; this change does
  not migrate or delete locale data. Future data migrations require restoring code and a
  pre-migration snapshot of the complete data tree together.
- No package version bump is included; the current version remains **26.4.0** until an explicit
  release decision.

## [26.4.0] — 2026-12-26 — msgstr raw-asterisk startup guard (TK-85/TK-115)

#### Added

- Startup and dry-run CLI warnings for resulting msgstrs with raw asterisk emphasis under marker
  msgids, emitted through the shared formatter in deterministic report order.
- The gating `BDD @markers-guard` CI job on Node 22.x, using the separate
  `cucumber.markers-guard.json` configuration and never a combined Cucumber run.
- Thirteen active lock-guard entries, including present-but-not-armed protection for the
  markers-guard feature.

#### Deploy and rollback notes

- Take a snapshot of the live locales tree before the first start of this version.
- **Downgrade trap.** Roll back the code and the locales tree together as one unit. Rolling back
  only the code can re-extract legacy flat keys, recreate empty msgstrs and drop migrated
  translations; rolling back only the locales can make the new code migrate them again.

## [26.3.0] — 2026-12-20 — emphasis-markers chain (phases 2 → 3 → 4, TK-107)

One minor release carrying the whole emphasis-markers chain (contract "roundtable-synthesis",
TK-85): translated blocks keep markdown emphasis and strong as `{em}`/`{strong}` msgid/msgstr
markers, and legacy flat entries migrate automatically at startup.

#### Added

- `blockMsgid` (phase 2): the single msgid computation site, `kind: markers | flat` carried as
  data (migration gate, never re-sniffed from bytes); formatted blocks now extract
  `{em}…{/em}` / `{strong}…{/strong}` msgids while every out-of-scope block keeps its
  byte-frozen flat msgid.
- §3.8 entry migration (phase 2): a markers msgid with no exact hit copies the hand-typed
  msgstr (and the entry comments) off the legacy flat entry `stripTokens(msgid)`, appending
  the machine comment `# msgid updated automatically: emphasis markers added` exactly once;
  the legacy entry then drops as an orphan. Rewritten locale files are delivered by
  write-temp-then-rename, never truncated in place.
- Additive `marks` projection (phase 3): translated `elements` carry
  `marks: [{style, start, end}]` spans on the existing inline element types (GraphQL schema
  and `parseMarkdown`), no new union members.
- Phase 4: rule-(a) extension (`blockMsgid` routed by `kind`), `tokensToMdast` canonical
  emission (emphasis around strong), catalog entries gated on `validateMarkers` at build, and
  the whole `@emphasis` BDD cluster (30 scenarios) merged: the CI step now GATES staging.
- Self-carried demonstration in the repository's example data tree: `src/data/content/emphasis-demo/page.md`
  (markdown emphasis/strong) + `src/data/locales/emphasis-demo/fr.po` (hand-typed msgstrs under
  the legacy FLAT keys, including repositioned emphasis and a valid zero-pair) — the end-to-end
  dry-run evidence of TK-107 step 0'/1' runs on a `cp -a` copy of THIS tree.
- CI arming (TK-96 procedure, both flips in the phase-4 merge): the four pending entries of
  `scripts/emphasis-lock-manifest.json` are now `active: true` (lock-guard runs 10/10 on every
  push) and `continue-on-error` was removed from the `BDD @emphasis` step.

#### Changed

- Page msgids are computed through `blockMsgid` in the maintenance pass: formatted blocks
  that previously recorded a flattened msgid now record the markers msgid; their flat legacy
  entries migrate at the next start (see the ops notes below).

#### Deploy and rollback notes (chain contract §5)

- **Snapshot rule.** Take a snapshot of the live locales tree BEFORE the first start of this
  version on the real deployment data root. The CEO explicitly waived the pre-migration
  snapshot for the repository demonstration (decision 2026-12-20, TK-85 message `14d52abd`):
  the end-to-end dry-run was carried on the committed example tree, NOT on the production
  `.po` files — that demonstration proves nothing about the real tree, so the §5 rule
  applies in full to the first real start (deployment is the CEO's `main`).
- **Downgrade trap.** Rolling the code back to a pre-26.3.0 version WITHOUT restoring the
  locales tree together with it orphans the migrated markers msgids: the older extraction
  looks up flat keys, records them again with empty msgstr and drops the migrated entries as
  orphans — the hand-typed translations are lost. A rollback therefore restores code and
  locales tree as ONE unit (the §5 snapshot).
- **Post-deploy observables.** On the live locales tree after the first start, the migrated
  entries are marked by the comment `# msgid updated automatically: emphasis markers added`
  (exactly once per migrated entry) and the flat legacy msgids are gone; `scripts/maintain-locales-dry-run.mjs`
  run on a copy afterwards reports `migrated 0 across 0 file(s)` once the migration has
  settled. (As of this release the startup pass logs failures only: the `migrated N msgid(s)
across F file(s)` counter line is the dry-run CLI's output — a startup success log line for
  it is app work, not wired yet.)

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
