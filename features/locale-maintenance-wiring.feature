@content @target
Feature: Running the locale files maintenance at app start (target behavior - not yet implemented)
  # NOT YET IMPLEMENTED as app behavior. The maintenance capability itself is
  # specified in features/locale-files-maintenance.feature and implemented as
  # a callable entry point, but src/index.ts never calls it: today the app
  # starts without ever maintaining the locale files. This file specifies the
  # wiring - the app performing the maintenance pass at every start - and
  # settles the three reserves raised in the TK-45 review. The Rules of the
  # maintenance feature are NOT restated here; do not treat these scenarios
  # as live.

  The maintenance capability must not stay inert: at every start, the app
  crawls the content and brings the locale files under its locales root in
  step with it, for the configured locales, before the content is served.
  Configuration stays declarative ("the app is configured with the
  locales ..."): how the app learns its locales, its content root and its
  locales root is an implementation choice, deliberately not specified.

  # Round 4 decisions (TK-47), one per line of the TK-45 reserves:
  # - Granularity (reserve 1): a source string is one presented block of a
  #   page, and a list contributes one entry per list item. This matches the
  #   hand-written .po files already committed (src/data/locales): the
  #   whole-block extraction is the defect to fix, not the .po convention.
  # - Comments (reserve 2): rewriting a locale file preserves its comments.
  #   A file already in step is left untouched byte for byte (maintenance
  #   feature), so this only constrains rewrites.
  # - Prune scope (reserve 3): the pass deletes exactly the locale files of
  #   pages no longer part of the content. A removed page takes its
  #   sub-pages' files with it; a sub-page still in the content keeps its
  #   files even when its parent page is gone.

  # PRODUCT DECISION PENDING CEO ARBITRATION: the failure Rule below assumes
  # "log the failure and keep starting" - an unusable locales root does not
  # prevent serving content, and translators see the reported failure. The
  # alternative "refuse to start" was not chosen for that reason. If the CEO
  # flips the decision, only the last Rule changes.

  Background:
    Given the content root contains a home page and an "about" page
    And the app is configured with the locales "en", "fr" and "cs"

  Rule: The app performs a maintenance pass at every start

    Scenario: Starting with no locale file yet maintains the whole content
      Given no locale file exists for the "about" page
      And no root locale file exists
      When the app starts
      Then the "about" page has a locale file for each of the locales "en", "fr" and "cs"
      And a root locale file exists for each of the locales "en", "fr" and "cs"

    Scenario: Content changed since the previous start is picked up at the next start
      Given the locale files of the content were created at a previous start
      And the content root now also contains a "team" page
      And no locale file exists for the "team" page
      When the app starts
      Then the "team" page has a locale file for each of the locales "en", "fr" and "cs"
      And the locale files of the other pages are unchanged

  Rule: A source string is one presented block, and a list item is a string of its own

    Scenario: Each item of a list is recorded as its own entry
      Given the "about" page presents the list with the items "Fast setup" then "Friendly support"
      And no locale file exists for the "about" page
      When the app starts
      Then the locale file of the "about" page for each configured locale records the msgid "Fast setup"
      And the locale file of the "about" page for each configured locale records the msgid "Friendly support"
      And no msgid in the locale files of the "about" page contains both "Fast setup" and "Friendly support"

  Rule: Rewriting a locale file preserves its comments

    Scenario: A comment above a kept entry survives a rewrite
      Given the locale file of the "about" page for the locale "fr" contains the comment "# English-first: leave empty until final wording" above the entry for "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the msgid "Our Mission"
      And the "about" page presents the content strings "Our Mission" and "Our History"
      And the locale file of the "about" page for the locale "fr" does not record "Our History"
      When the app starts
      Then the locale file of the "about" page for the locale "fr" records the msgid "Our History"
      And the comment "# English-first: leave empty until final wording" still appears above the entry for "Our Mission"
      And the other comments of the locale file of the "about" page for the locale "fr" are kept

  Rule: The pass deletes exactly the locale files of the pages that are gone

    Scenario: A removed page takes the locale files of its sub-pages with it
      Given the locale files of the content were created at a previous start
      And the content also contained the "events" page and its "events/past" sub-page
      And neither the "events" page nor the "events/past" sub-page is part of the content anymore
      When the app starts
      Then no locale file exists for the "events" page
      And no locale file exists for the "events/past" sub-page
      And the locale files of the other pages are unchanged

    Scenario: A removed sub-page loses only its own locale files
      Given the locale files of the content were created at a previous start
      And the content also contained the "about/team" sub-page
      And the "about/team" sub-page is no longer part of the content while the "about" page is
      When the app starts
      Then no locale file exists for the "about/team" sub-page
      And the locale files of the "about" page are unchanged

    Scenario: A kept sub-page keeps its locale files when its parent page is gone
      Given the locale files of the content were created at a previous start
      And the content also contained the "about/team" sub-page
      And the "about" page is no longer part of the content while the "about/team" sub-page is
      When the app starts
      Then the locale files of the "about/team" sub-page are unchanged, byte for byte
      And no locale file exists for the "about" page

  Rule: A failed maintenance pass never keeps the app from starting

    # Failure policy pending CEO arbitration - see the decision note at the
    # top of this file. Deliberate silence: no scenario asserts which locale
    # files exist after a failure, only that the app starts and reports.

    Scenario: The locales root is unusable
      Given the app's locales root is missing
      When the app starts
      Then the app starts and serves the content
      And the app reports in its startup log that the locale files could not be maintained

    Scenario: A configured locale cannot be used as a locale file name
      Given the configured locales change from "en", "fr" and "cs" to "en", "fr" and "fr fr"
      When the app starts
      Then the app starts and serves the content
      And the app reports in its startup log that the locale files could not be maintained
