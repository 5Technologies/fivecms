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
  # unparseable — the same defect fixed on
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
