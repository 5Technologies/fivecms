@content @target
Feature: Serving content translations by locale (target behavior - not yet implemented)
  Content is authored in English and translated per locale in the .po locale
  file of each page (features/locale-files-maintenance.feature). A reader can
  ask for a page in any supported locale, and the structured view comes back
  with the recorded translations applied, while the verbatim source stays
  identical byte for byte whatever the locale.

  # (The description must sit directly under the Feature line: in Gherkin a
  # comment before the description swallows it — this file used to put the
  # comment block first, which silently made it unparseable. Fixed in TK-78
  # when the file gained its cucumber-js executable layer.)
  #
  # NOT YET IMPLEMENTED. These scenarios are the specification to build
  # against, not a description of current behavior. Do not treat them as live.
  #
  # This file specifies translated READS through the content query: slice 1
  # (translated reads for headings and paragraphs) is specced and built here;
  # slice 2A (lists in the structured view, item by item) fills the later-slice
  # rule below (CEO, 2026-12-11: "lists in a second slice"). Editing a
  # translation through GraphQL (the updateTranslation mutation) stays out of
  # scope: slice 2B, to be specified in its own feature file when scheduled
  # (CEO and COL, TK-52).
  #
  # Resolved conventions (validated by COL and the CEO, TK-52):
  # - The content query takes an optional locale: content(path: String!,
  #   locale: SiteLocale). The set of supported locales is built at startup
  #   from FIVECMS_LOCALES; this file declares "en", "fr" and "cs". HOW the app
  #   is configured is an implementation choice and deliberately not specified
  #   (same convention as features/locale-files-maintenance.feature).
  # - Resolution precedence: explicit locale > the reader's browser language
  #   preference (the Accept-Language request header) > the app's default
  #   locale. The header mechanics are an implementation detail; at the
  #   business level the observable notion is "the reader's browser asks for
  #   a locale".
  # - An unknown locale in the explicit parameter fails the query with an
  #   explicit error, in the same clean, sanitized family as the path errors
  #   (features/content-page.feature).
  # - An empty or missing translation falls back to the source text (CEO,
  #   2026-12-11, confirming the TK-38 assumption): never an empty string,
  #   never an error.
  # - The verbatim source is never translated: rawMarkdown stays the single
  #   truth on disk (features/content-raw-markdown.feature).
  # - Translation applies to the structured view only: each section's raw
  #   section and its elements (features/content-sections.feature,
  #   features/content-elements.feature).
  # - Slice 2A (CEO, 2026-12-11 "lists in a second slice"; COL decisions):
  #   list items are elements of the structured view, translated item by
  #   item through the same msgid keys the maintenance pass already records
  #   (features/locale-files-maintenance.feature: one msgid per list item).
  #   Nested lists stay structurally nested in the read; translation
  #   granularity stays flat, item by item. Editing a translation through
  #   GraphQL (the updateTranslation mutation) remains out of scope: slice
  #   2B, to be specified in its own feature file when scheduled.
  # - Slice 3 (frozen contract, COL arbitration after the TK-73 round table,
  #   2026-12-13 — unanimous: A semantics, D implementation in hardened form
  #   (a), B and C refused): the raw section and the elements of a section are
  #   two views of ONE translated tree. Observable changes are defect
  #   corrections only: no word-boundary false positives, no cross-section
  #   rewrite, no msgstr→msgstr chaining, and a msgstr carrying
  #   markdown-significant characters arrives escaped as literal text in the
  #   raw section, never injected as markdown syntax. The five frozen
  #   scenarios carry the @coherence tag: they form the executable layer run
  #   by cucumber-js from features/step_definitions/ (chain v2) — they stay
  #   red until the implementation lands, by design.

  Background:
    Given the app is configured with the locales "en", "fr" and "cs", "en" being the default locale

  Rule: The explicitly requested locale drives the translated read

    @smoke
    Scenario: A page is served in an explicitly requested locale
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      When the content of the page "about" is queried in the locale "fr"
      Then the translated text "Notre mission" is served for the string "Our Mission"

    Scenario: The explicitly requested locale wins over the reader's browser preference
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the locale file of the "about" page for the locale "cs" records the translation "Naše mise" for "Our Mission"
      And the reader's browser asks for the locale "cs"
      When the content of the page "about" is queried in the locale "fr"
      Then the translated text "Notre mission" is served for the string "Our Mission"

  Rule: With no explicit locale, the reader's browser preference decides

    Scenario: The browser preference serves the translated read
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "cs" records the translation "Naše mise" for "Our Mission"
      And the reader's browser asks for the locale "cs"
      When the content of the page "about" is queried
      Then the translated text "Naše mise" is served for the string "Our Mission"

    Scenario: A browser preference without any supported locale falls back to the default locale
      # Assumption (TK-52, to confirm by COL): an unsupported browser
      # preference never fails the query; resolution moves on to the default
      # locale. Only the explicit locale parameter produces the unsupported
      # locale error.
      Given the "about" page presents the content string "Our Mission"
      And the reader's browser asks for the locale "de"
      When the content of the page "about" is queried
      Then the page is served in the default locale "en"

  Rule: A locale outside the configured set fails the query explicitly

    Scenario: Requesting a locale the app was not configured with
      When the content of the page "about" is queried in the locale "de"
      Then the query fails with an error naming the locale "de" as unsupported

  Rule: The verbatim source is never translated

    Scenario Outline: rawMarkdown is served untouched whatever the requested locale
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      When the raw markdown of the "about" page is queried in the locale "<locale>"
      Then the source is served exactly as it is on disk, the translation "Notre mission" not substituted

      Examples:
        | locale |
        | en |
        | fr |

    Scenario: Every locale receives the very same source bytes
      When the raw markdown of the "about" page is queried in the locale "en"
      And the raw markdown of the "about" page is queried in the locale "fr"
      Then both queries serve the identical source, byte for byte

  Rule: Translations are applied to the structured view

    Scenario: A section's raw section carries the translations
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      When the sections of the "about" page are queried in the locale "fr"
      Then the raw section holding "Our Mission" reads "Notre mission" instead

    Scenario: A translated heading keeps its level
      Given the "about" page presents the content string "About Our Company"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre entreprise" for "About Our Company"
      When the elements of the "Hero" section of the "about" page are queried in the locale "fr"
      Then the element of the source heading "About Our Company" comes back as a heading of level 1 titled "Notre entreprise"

    Scenario: A translated paragraph comes back as its translated text
      Given the "about" page presents the content string "We are a team dedicated to building flexible content management solutions."
      And the locale file of the "about" page for the locale "fr" records the translation "Nous formons une équipe dédiée à des solutions de gestion de contenu flexibles." for that string
      When the elements of the "Hero" section of the "about" page are queried in the locale "fr"
      Then the element of the source paragraph "We are a team dedicated to building flexible content management solutions." comes back reading "Nous formons une équipe dédiée à des solutions de gestion de contenu flexibles."

    # Slice 3 coherence cluster (frozen scenarios, COL arbitration after the
    # TK-73 round table): a consumer rendering the raw section of a section
    # must never be contradicted by a consumer rendering its elements. One
    # translation decision per string and per section, observable identically
    # in both views.

    @smoke @coherence
    Scenario: The raw section and the elements of a section tell the same story
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Rapide" for "Fast"
      And the locale file of the "facts" page for the locale "fr" records the msgid "Reliable" with an empty msgstr
      When the sections of the page "facts" are queried in the locale "fr"
      Then the raw section of the "Facts" section carries the translation "Rapide" for "Fast"
      And the raw section of the "Facts" section keeps "Reliable" in the source language
      And the element of the source list item "Fast" comes back reading "Rapide"
      And the element of the source list item "Reliable" comes back reading "Reliable"

    @coherence
    Scenario: A translation is replaced where it is content, nowhere else
      # Guard against the word-boundary false positive: recording a
      # translation for "Fast" must never rewrite the longer source string
      # "Fastest thing" of the same section.
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Fastest thing

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Rapide" for "Fast"
      When the sections of the page "facts" are queried in the locale "fr"
      Then the raw section of the "Facts" section carries the translation "Rapide" for "Fast"
      And the raw section of the "Facts" section keeps "Fastest thing" in the source language
      And the element of the source list item "Fast" comes back reading "Rapide"
      And the element of the source list item "Fastest thing" comes back reading "Fastest thing"

    @coherence
    Scenario: A string recorded for one section is not rewritten in another section's raw section
      # Guard against the page-wide-catalog contamination: a translation
      # recorded through the "Facts" section's string must leave every other
      # section's raw section untouched, exactly as its elements already do.
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast

        "--

        --"Intro

        Fast cars win.

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Rapide" for "Fast"
      When the sections of the page "facts" are queried in the locale "fr"
      Then the raw section of the "Facts" section carries the translation "Rapide" for "Fast"
      And the raw section of the "Intro" section keeps "Fast cars win." in the source language
      And the element of the source paragraph "Fast cars win." comes back reading "Fast cars win."

    @coherence
    Scenario: A msgstr holding markdown characters arrives escaped, never injected as syntax
      # Frozen contract: the translation is content, never structure. The raw
      # section must carry the msgstr's markdown-significant characters as
      # literal text — read back as markdown, the section still shows the
      # blocks the author wrote, only the strings replaced.
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Not *so* fast" for "Fast"
      When the sections of the page "facts" are queried in the locale "fr"
      Then the element of the source list item "Fast" comes back reading "Not *so* fast"
      And the raw section of the "Facts" section holds "Not *so* fast" as literal text, its markdown characters escaped

  Rule: List items are elements of the structured view

    # Slice 2A (CEO, 2026-12-11: "lists in a second slice"; COL decisions).
    # Every list item — ordered or unordered — is a recognizable element, in
    # the order the author wrote it, with its list kind preserved. Pages with
    # lists are declared as fixtures, like in features/content-elements.feature.

    @smoke
    Scenario: The items of an unordered list come back as elements, in order
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable
        - Flexible

        "--
        """
      When the elements of the "Facts" section of the page "facts" are queried
      Then the elements are, in order:
        | type       | content   |
        | list item  | Fast      |
        | list item  | Reliable  |
        | list item  | Flexible  |
      And the three items come back as part of an unordered list

    Scenario: The items of an ordered list keep their positions
      Given a page "steps" declared as:
        """
        --"Steps

        1. Install
        2. Configure
        3. Run

        "--
        """
      When the elements of the "Steps" section of the page "steps" are queried
      Then the first list item reads "Install"
      And the second list item reads "Configure"
      And the third list item reads "Run"
      And the items come back as part of an ordered list

    Scenario: A nested list stays under the item that contains it
      Given a page "faq" declared as:
        """
        --"Faq

        - Fast
          - Startup
          - Rendering

        "--
        """
      When the elements of the "Faq" section of the page "faq" are queried
      Then the list item "Fast" comes back carrying a nested list whose items, in order, read "Startup" then "Rendering"
      And no nested item is served as a top-level item of the "Faq" section

  Rule: A list item is translated through its own msgid

    # The maintenance pass already records one msgid per list item, in reading
    # order (features/locale-files-maintenance.feature): the translated read
    # uses those same keys, so extraction and serving never drift. Granularity
    # stays flat, item by item, even for nested lists.

    Scenario: A list item with a recorded translation serves its translated text
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Rapide" for "Fast"
      And the locale file of the "facts" page for the locale "fr" records the translation "Fiable" for "Reliable"
      When the elements of the "Facts" section of the page "facts" are queried in the locale "fr"
      Then the element of the source list item "Fast" comes back reading "Rapide"
      And the element of the source list item "Reliable" comes back reading "Fiable"

    Scenario: A list item whose translation is empty serves the source text of the item
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the msgid "Fast" with an empty msgstr
      When the elements of the "Facts" section of the page "facts" are queried in the locale "fr"
      Then the element of the source list item "Fast" comes back reading "Fast"
      And the query succeeds without an error

    Scenario: A list item absent from the locale file serves the source text of the item
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the translation "Fiable" for "Reliable"
      And no locale file of the "facts" page records "Fast"
      When the elements of the "Facts" section of the page "facts" are queried in the locale "fr"
      Then the element of the source list item "Fast" comes back reading "Fast"
      And the element of the source list item "Reliable" comes back reading "Fiable"
      And the query succeeds without an error

    Scenario: A nested list records its sub-items as separate msgids, not the list itself
      Given a page "faq" declared as:
        """
        --"Faq

        - Fast
          - Startup
          - Rendering

        "--
        """
      And the locale files of the "faq" page were created by the maintenance pass
      When the locale file of the "faq" page for the locale "fr" is inspected
      Then it records one msgid each for "Fast", "Startup" and "Rendering"
      And no msgid records the nested list as a whole

  Rule: A page holding a list keeps its verbatim source untouched

    Scenario: rawMarkdown keeps the list bytes untouched whatever the locale
      Given a page "faq" declared as:
        """
        --"Faq

        - Fast
          - Startup
          - Rendering

        "--
        """
      And the locale file of the "faq" page for the locale "fr" records the translation "Rapide" for "Fast"
      When the raw markdown of the page "faq" is queried in the locale "fr"
      Then the source is served exactly as it is on disk, list markers included, the translation "Rapide" not substituted

  Rule: A missing translation falls back to the source text

    Scenario: A string whose translation is empty serves the source text
      Given the "about" page presents the content string "Our Team"
      And the locale file of the "about" page for the locale "fr" records the msgid "Our Team" with an empty msgstr
      When the content of the page "about" is queried in the locale "fr"
      Then the original text "Our Team" is served for that string
      And the query succeeds without an error

    Scenario: A string absent from the locale file serves the source text
      Given the "about" page presents the content string "Careers"
      And no locale file of the "about" page records "Careers"
      When the content of the page "about" is queried in the locale "fr"
      Then the original text "Careers" is served for that string
      And the query succeeds without an error

    @coherence
    Scenario: A section's raw section keeps untranslated strings in the source language
      # Frozen contract (CEO question, TK-73 round table): the fallback is a
      # structured-view concept, not an elements-only one — an empty msgstr or
      # an absent msgid leaves the section's raw section in the source
      # language, exactly like its elements: both views stay coherent.
      Given a page "facts" declared as:
        """
        --"Facts

        - Fast
        - Reliable

        "--
        """
      And the locale file of the "facts" page for the locale "fr" records the msgid "Fast" with an empty msgstr
      And no locale file of the "facts" page records "Reliable"
      When the sections of the page "facts" are queried in the locale "fr"
      Then the raw section of the "Facts" section keeps "Fast" in the source language
      And the raw section of the "Facts" section keeps "Reliable" in the source language
      And the element of the source list item "Fast" comes back reading "Fast"
      And the element of the source list item "Reliable" comes back reading "Reliable"
      And the query succeeds without an error

  Rule: The translated read stays live and coherent per page, file state and locale

    Scenario: A translation edited on disk is served without a redeploy
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the content of the page "about" has been queried in the locale "fr"
      When the locale file of the "about" page for the locale "fr" is edited on disk to record "Notre cause" for "Our Mission"
      And the content of the page "about" is queried in the locale "fr" again
      Then the translated text "Notre cause" is served for the string "Our Mission"

    Scenario: Serving one locale never alters the translated read of another
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the locale file of the "about" page for the locale "cs" records the translation "Naše mise" for "Our Mission"
      When the content of the page "about" is queried in the locale "fr"
      And the content of the page "about" is queried in the locale "cs"
      And the content of the page "about" is queried in the locale "fr" again
      Then the translated text "Notre mission" is served for the string "Our Mission"
