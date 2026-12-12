@content @target
Feature: Serving content translations by locale (target behavior - not yet implemented)
  # NOT YET IMPLEMENTED (slice 1: translated reads). Locale data exists under
  # src/data/locales/*.po (English-first, empty msgstr), but no resolver applies
  # it to a query today. These scenarios are the specification to build against,
  # not a description of current behavior. Do not treat them as live.
  #
  # Slice 1 covers translated READS through the content query only. Editing a
  # translation through GraphQL (the updateTranslation mutation) is slice 2,
  # out of scope here, and will be specified in its own feature file when
  # scheduled (CEO and COL, TK-52).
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
  # - Lists in elements are deferred to a second slice (CEO, 2026-12-11):
  #   slice 1 covers headings and paragraphs only.

  Content is authored in English and translated per locale in the .po locale
  file of each page (features/locale-files-maintenance.feature). A reader can
  ask for a page in any supported locale, and the structured view comes back
  with the recorded translations applied, while the verbatim source stays
  identical byte for byte whatever the locale.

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

  Rule: Lists in elements are a later slice

    # Deferred to a second slice (CEO, 2026-12-11): exposing list elements in
    # the translated structured view is out of slice 1's scope, which covers
    # headings and paragraphs only. No acceptance scenario here on purpose.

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
