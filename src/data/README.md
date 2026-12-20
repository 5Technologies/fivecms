# Data Directory Structure

This directory contains all content files separate from the codebase.

## Current Structure

- `content/` - All markdown content files with frontmatter
- `locales/` - PO translation files (mirroring content structure)
- `nav/` - YAML navigation configuration files

## Emphasis Demo Page (`content/emphasis-demo`)

Self-carried end-to-end demonstration for the emphasis-markers chain
(TK-85 contract §3.8): the page body contains markdown emphasis and strong
blocks, and `locales/emphasis-demo/fr.po` holds hand-typed msgstrs under the
legacy FLAT msgids exactly as the pre-chain extraction recorded them. The
startup maintenance pass (and `scripts/maintain-locales-dry-run.mjs` on a
copy) migrates those flat keys onto the derived `{em}`/`{strong}` msgids,
copying the msgstr (including repositioned emphasis and zero-pair cases) and
appending the machine migration comment exactly once. This is example data
only: it is never a production locales tree, and dry runs must run on a `cp -a`
copy, never on a live tree.

## Design Principle

**Content should be completely independent of implementation language.**

This allows you to:

- Switch from TypeScript to Rust, Go, or any other language
- Edit content without touching code
- Version control content separately if needed
- Use the same content with different frontends
