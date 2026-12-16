@content @target
Feature: Keeping locale files in step with the content (target behavior - not yet implemented)
  The locale files under the locales root must never drift from the
  content. The app is configured with a set of locales; that set drives
  generation: at start, every page gets one locale file per configured
  locale, mirroring the content tree. A newly created file is pre-filled
  with the page's English source strings as msgids, msgstr empty, and
  every content string missing from a locale file is recorded there -
  English-first, msgstr empty. A string removed from a page loses its
  whole entry from every locale file of that page, hand-typed
  translations included. Translators always have a complete, current and
  stable file to work on.

  # NOT YET IMPLEMENTED. This is the maintenance slice of the locale story;
  # reading and updating translations is specified in
  # features/content-translations.feature. Separate implementation slice,
  # hence a separate feature file. Do not treat these scenarios as live.
  #
  # The description must sit directly under the Feature line: in Gherkin a
  # comment before the description swallows it and silently makes the file
  # unparseable — the same defect that was fixed on
  # features/content-translations.feature in TK-78. It surfaced here when
  # TK-90 gave this file its executable @emphasis layer.
  #
  # Vocabulary resolved from the CEO draft (TK-40):
  # - "the first time the app crawls to contents": the content crawl runs
  #   at app start; "first time" means no locale file exists yet for a
  #   page. The observable trigger is: the app starts.
  # - "the right order": the msgids of a locale file follow the reading
  #   order of the page (top to bottom). Testable invariant: a new string
  #   is recorded at the position its page text occupies.
  # - "all po files corresponding to the page": exactly one locale file
  #   per page per configured locale, mirroring the content tree: the
  #   "about" page -> about/en.po, about/fr.po, about/cs.po; the home
  #   page -> one root file per locale (en.po, fr.po, cs.po).

  # Round 2 decisions (CEO additions, TK-41):
  # - The configured locale set is stated declaratively in the Background
  #   ("the app is configured with the locales ..."). HOW the app is
  #   configured is an implementation choice and deliberately NOT
  #   specified.
  # - Pre-filling of msgids (including in non-source locales such as
  #   "fr" and "cs") is specified as a dedicated Rule, so the
  #   structure-vs-content split stays clean.
  # - Removing a string from a page is destructive on purpose: the whole
  #   entry (msgid AND msgstr, hand-typed translation included) is
  #   deleted from every locale file of that page at the next start.
  # - The fate of a whole PAGE removal was left open in Round 2; the CEO
  #   settled it in Round 3 (TK-42), see the last Rule below.

  Background:
    Given the content root contains a home page and an "about" page
    And the app is configured with the locales "en", "fr" and "cs"

  Rule: The configured locales drive generation - one locale file per page per configured locale

    Scenario: Each configured locale gets its own file for the "about" page
      Given no locale file exists for the "about" page
      When the app starts
      Then the "about" page has a locale file for each of the locales "en", "fr" and "cs"
      And no locale file exists for the "about" page for any locale other than "en", "fr" or "cs"

    Scenario: Each configured locale gets its own root file for the home page
      Given no root locale file exists
      When the app starts
      Then a root locale file exists for each of the locales "en", "fr" and "cs"

    Scenario: A page added since the previous start gets a file in each configured locale
      Given the locale files of the content were created at a previous start
      And the content root now also contains a "team" page
      And no locale file exists for the "team" page
      When the app starts
      Then the "team" page has a locale file for each of the locales "en", "fr" and "cs"
      And the locale files of the other pages are unchanged

  Rule: A newly created locale file is pre-filled with the page's English source strings

    Scenario: A created file records every source string of its page as a msgid
      Given the "about" page presents the content strings "Our Mission" and "Our Team"
      And no locale file exists for the "about" page
      When the app starts
      Then the locale file of the "about" page for each configured locale records the msgid "Our Mission"
      And the locale file of the "about" page for each configured locale records the msgid "Our Team"
      And every msgstr in the locale files of the "about" page is empty

    Scenario: A non-source locale file is pre-filled with the English source, not with a translation
      Given the "about" page presents the content string "Our Mission"
      And no locale file exists for the "about" page
      When the app starts
      Then the locale file of the "about" page for the locale "fr" records the msgid "Our Mission"
      And the msgstr of "Our Mission" in the locale file of the "about" page for the locale "fr" is empty

  Rule: A content string is recorded in the locale file of its own page

    Scenario: A string added to a page is recorded in that page's locale files
      Given the locale files of the "about" page already exist
      And the "about" page presents the content string "Join our team"
      And no locale file of the "about" page contains "Join our team"
      When the app starts
      Then the locale file of the "about" page for each configured locale contains the msgid "Join our team"
      And every msgstr of "Join our team" in the locale files of the "about" page is empty
      And no locale file of another page contains "Join our team"

    Scenario: A string added to the home page is recorded in the root locale files
      Given the root locale files already exist
      And the home page presents the content string "Get started"
      And no root locale file contains "Get started"
      When the app starts
      Then the root locale file for each configured locale contains the msgid "Get started"
      And no locale file of any other page contains "Get started"

  Rule: Recorded strings follow the reading order of the page

    Scenario: A string inserted in the middle of a page is recorded in place
      Given the locale files of the "about" page already exist
      And the "about" page presents, in reading order, the content strings "Our Mission" then "Our Team"
      And the locale file of the "about" page for each configured locale already records the msgid "Our Team"
      When the app starts
      Then the msgids of the locale file of the "about" page for each configured locale appear in the order "Our Mission" then "Our Team"
      And the entry for "Our Team" keeps its recorded msgstr

  Rule: Recording again never duplicates a string nor alters an entry

    Scenario: A string already recorded stays recorded exactly once
      Given the locale files of the "about" page already exist
      And the locale file of the "about" page for each configured locale already records the msgid "Join our team"
      When the app starts
      Then the locale file of the "about" page for each configured locale contains exactly one entry for "Join our team"
      And the locale files of the "about" page are otherwise unchanged

    Scenario: Translations entered by hand survive a start while their string is on the page
      Given the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for the string "Our Mission"
      And the "about" page presents the content string "Our Mission"
      When the app starts
      Then the locale file of the "about" page for the locale "fr" still records "Notre mission" for "Our Mission"

    Scenario: Starting without any content change leaves every locale file untouched
      Given every content string is already recorded in the locale file of its page for each configured locale
      When the app starts
      Then every locale file is unchanged, byte for byte

  Rule: A string removed from a page loses its whole entry from every locale file of that page

    Scenario: A string removed from the page loses its entry, hand-typed translation included
      Given the locale files of the "about" page already exist
      And the locale file of the "about" page for each configured locale records the msgid "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the "about" page no longer presents the content string "Our Mission"
      When the app starts
      Then no locale file of the "about" page contains an entry for "Our Mission"
      And the text "Notre mission" appears nowhere in the locale files of the "about" page
      And the other entries of the locale files of the "about" page are unchanged

  Rule: A removed page loses its locale files; a removed locale keeps its files

    # Round 3 decisions (CEO, TK-42):
    # - A page entirely removed from the content has its locale files
    #   deleted at the next start. Destructive on translations on
    #   purpose, consistent with the string-removal rule above: the
    #   translations go away with the content they belong to.
    # - A locale withdrawn from the configuration does NOT have its
    #   existing file tree (root + per page) deleted or altered: the
    #   files are kept untouched. Generation continues normally for the
    #   locales that are still configured.
    # - Both scenarios carry their own configuration change as a Given,
    #   so the Background ("en", "fr", "cs") stays valid and unbroken
    #   for every other scenario. Scope is strict: the msgids of kept
    #   files, renames and other side effects are deliberately not
    #   specified.

    Scenario: A page removed from the content loses all of its locale files
      Given the locale files of the content were created at a previous start
      And the "about" page is no longer part of the content
      When the app starts
      Then no locale file exists for the "about" page
      And the root locale files are unchanged

    Scenario: A locale removed from the configuration keeps its existing locale files
      Given the locale files of the content were created at a previous start
      And the configured locales change from "en", "fr" and "cs" to "en" and "fr"
      When the app starts
      Then every locale file for the locale "cs" is unchanged, byte for byte
      And the "about" page has a locale file for each of the locales "en" and "fr"
      And a root locale file exists for each of the locales "en" and "fr"

  Rule: A flattened key of a formatted block migrates to emphasis markers without losing its translation

    # Frozen contract (TK-85 round table synthesis §3 and §7, CEO decisions of
    # 2026-12-15): extraction of a formatted block now records its msgid with
    # canonical paired markers — {em}…{/em} for emphasis, {strong}…{/strong}
    # for strong; the author's "_" and "*" spellings normalize to the SAME
    # marker key, and the rawMarkdown bytes are never touched. Because this
    # pass deletes every entry whose msgid no longer matches the extraction,
    # the hand-typed translations the CEO already recorded under the old
    # flattened keys would vanish at the first start (features/
    # content-translations.feature, Rule "Inline emphasis survives the
    # translation round trip", states the read side). Migration is therefore
    # part of the maintenance contract:
    # - a legacy flattened entry of a block that is now marker-translatable is
    #   carried over: the marker msgid is recorded, its msgstr is taken from
    #   the legacy entry, and the entry gets the machine comment
    #   `# msgid updated automatically: emphasis markers added` — that exact
    #   text, written exactly once however many times the app starts;
    # - migration is idempotent: a second start changes the file nothing;
    # - one legacy key can spawn several marker keys (collision): the flat
    #   entry keeps its msgstr by exact match, every derived marker entry
    #   receives a COPY of the legacy msgstr plus the same comment;
    # - blocks out of the marker scope (links, code, images, autolinks,
    #   inline HTML, forced line breaks, or a literal {em}/{strong} spelling
    #   in the source text) keep today's flattened entry, untouched, with no
    #   migration comment;
    # - accepted asymmetry, logged in the decision record: removing the
    #   emphasis from the source text flips the block back to a flat msgid
    #   and orphans the marker entry — the existing deletion rule drops it,
    #   hand-typed translation included. Observable in the file, never an
    #   error.
    # Operational note (not Gherkin): a content-based snapshot of the live
    # locales tree is mandatory before the first start after the upgrade
    # (round table §5) — it protects against the downgrade trap.
    #
    # Executable through the cucumber profile "emphasis" from features/
    # step_definitions/content-translations.emphasis.steps.ts. Red until the
    # implementation lands, by design.

    @emphasis
    Scenario Outline: A formatted block records its msgid with emphasis markers
      Given the "news" page presents the paragraph "<source>"
      And no locale file exists for the "news" page
      When the app starts
      Then the locale file of the "news" page for the locale "fr" records the msgid "<msgid>"
      And the msgstr of "<msgid>" in the locale file of the "news" page for the locale "fr" is empty

      Examples:
        | source | msgid |
        | Breaking changes at the *universe* scale. | Breaking changes at the {em}universe{/em} scale. |
        | Breaking changes at the _universe_ scale. | Breaking changes at the {em}universe{/em} scale. |
        | Ship *fast **furious** speeds*. | Ship {em}fast {strong}furious{/strong} speeds{/em}. |

    @emphasis
    Scenario: A hand-typed translation under the flattened key is carried over to the marker key
      Given the locale file of the "news" page for the locale "fr" already records the translation "Des changements majeurs dans l'univers." for the flattened msgid "Breaking changes at the universe scale."
      And the "news" page presents the paragraph "Breaking changes at the *universe* scale."
      When the app starts
      Then the locale file of the "news" page for the locale "fr" records the msgid "Breaking changes at the {em}universe{/em} scale."
      And the msgstr of "Breaking changes at the {em}universe{/em} scale." in the locale file of the "news" page for the locale "fr" is "Des changements majeurs dans l'univers."
      And the entry for "Breaking changes at the {em}universe{/em} scale." in the locale file of the "news" page for the locale "fr" carries the comment "# msgid updated automatically: emphasis markers added" exactly once
      And no entry of the locale file of the "news" page for the locale "fr" records the msgid "Breaking changes at the universe scale."

    @emphasis
    Scenario: Starting twice never migrates an entry twice
      Given the locale file of the "news" page for the locale "fr" already records the translation "Des changements majeurs dans l'univers." for the flattened msgid "Breaking changes at the universe scale."
      And the "news" page presents the paragraph "Breaking changes at the *universe* scale."
      When the app starts
      And the app starts again
      Then the locale file of the "news" page for the locale "fr" is unchanged, byte for byte
      And the entry for "Breaking changes at the {em}universe{/em} scale." in the locale file of the "news" page for the locale "fr" carries the comment "# msgid updated automatically: emphasis markers added" exactly once

    @emphasis
    Scenario: A page holding both a plain string and its emphasized twin gets two keys, the legacy translation copied to the marker key
      Given the locale file of the "news" page for the locale "fr" already records the translation "Bonjour le monde." for the flattened msgid "Hello world."
      And the "news" page presents the paragraphs "Hello world." and "Hello *world*."
      When the app starts
      Then the entry for "Hello world." in the locale file of the "news" page for the locale "fr" keeps the msgstr "Bonjour le monde."
      And the locale file of the "news" page for the locale "fr" records the msgid "Hello {em}world{/em}."
      And the msgstr of "Hello {em}world{/em}." in the locale file of the "news" page for the locale "fr" is "Bonjour le monde."
      And the entry for "Hello {em}world{/em}." in the locale file of the "news" page for the locale "fr" carries the comment "# msgid updated automatically: emphasis markers added" exactly once

    @emphasis
    Scenario: Changing the emphasis spelling keeps the same marker key and its translation
      Given the locale file of the "news" page for the locale "fr" already records the translation "Des changements majeurs dans l'univers." for the msgid "Breaking changes at the {em}universe{/em} scale."
      And the "news" page presents the paragraph "Breaking changes at the _universe_ scale."
      When the app starts
      Then the msgstr of "Breaking changes at the {em}universe{/em} scale." in the locale file of the "news" page for the locale "fr" is "Des changements majeurs dans l'univers."
      And no entry of the locale file of the "news" page for the locale "fr" records the msgid "Breaking changes at the universe scale."
      And the locale file of the "news" page for the locale "fr" carries no migration comment

    @emphasis
    Scenario: Removing the emphasis from the source orphans the marker entry, hand-typed translation included
      # Accepted asymmetry (round table decision 9): the reverse mapping is
      # ambiguous, so v1 lets the existing deletion rule drop the orphan.
      # Observable in the file, never an error; the CEO re-types.
      Given the locale file of the "news" page for the locale "fr" already records the translation "Bonjour le monde." for the msgid "Hello {em}world{/em}."
      And the "news" page presents the paragraph "Hello world."
      When the app starts
      Then the locale file of the "news" page for the locale "fr" records the msgid "Hello world."
      And no entry of the locale file of the "news" page for the locale "fr" records the msgid "Hello {em}world{/em}."
      And the text "Bonjour le monde." appears nowhere in the locale files of the "news" page

    @emphasis
    Scenario Outline: A block out of the marker scope keeps its flattened entry untouched by the migration
      Given the locale file of the "news" page for the locale "fr" already records the translation "<msgstr>" for the flattened msgid "<flat>"
      And the "news" page presents the paragraph "<source>"
      When the app starts
      Then the entry for "<flat>" in the locale file of the "news" page for the locale "fr" keeps the msgstr "<msgstr>"
      And no entry of the locale file of the "news" page for the locale "fr" records the msgid "<marked>"
      And the locale file of the "news" page for the locale "fr" carries no migration comment

      Examples:
        | source | flat | marked | msgstr |
        | Read the *release notes* on [our blog](https://example.com/blog). | Read the release notes on our blog. | Read the {em}release notes{/em} on [our blog](https://example.com/blog). | Lisez les notes de version sur notre blog. |
        | Ship with the `--flag` set to *true*. | Ship with the --flag set to true. | Ship with the `--flag` set to {em}true{/em}. | Expédiez avec l'option --flag réglée sur true. |
        | Ship *fast*, see <https://example.com>. | Ship fast, see https://example.com. | Ship {em}fast{/em}, see <https://example.com>. | Expédiez vite, consultez https://example.com. |
        | The *word* is <b>bold</b> in html. | The word is <b>bold</b> in html. | The {em}word{/em} is <b>bold</b> in html. | Le mot est en gras en html. |
        | See the *logo* at ![Five logo](https://example.com/logo.png). | See the logo at . | See the {em}logo{/em} at ![Five logo](https://example.com/logo.png). | Voyez le logo Five ici. |

    @emphasis
    Scenario: A source paragraph spelling a marker literally keeps its flattened entry, never a migration
      Given the locale file of the "news" page for the locale "fr" already records the translation "Nous écrivons des accolades littérales." for the flattened msgid "We write {em}literal{/em} braces."
      And the "news" page presents the paragraph "We write {em}literal{/em} braces."
      When the app starts
      Then the entry for "We write {em}literal{/em} braces." in the locale file of the "news" page for the locale "fr" keeps the msgstr "Nous écrivons des accolades littérales."
      And the locale file of the "news" page for the locale "fr" carries no migration comment
