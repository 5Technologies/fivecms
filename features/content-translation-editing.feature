@content @target
Feature: Editing a translation through GraphQL (target behavior - not yet implemented)
  # NOT YET IMPLEMENTED. These scenarios are the specification to build
  # against, not a description of current behavior. Do not treat them as live.
  #
  # Slice 2B of the locale story (TK-62), the second tranche announced to the
  # CEO in the content-translations skeleton (features/content-translations.
  # feature): the updateTranslation mutation that lets an editor set a msgstr
  # in a page's locale file through GraphQL, without editing the file by
  # hand. Editing on disk keeps working in the meantime. The reads stay
  # specified in features/content-translations.feature; the maintenance pass
  # that owns the msgids stays specified in
  # features/locale-files-maintenance.feature.
  #
  # COL architecture decisions (TK-62 plan, encoded here, not to be reopened):
  # - Shape: mutation updateTranslation(path, locale, msgid, msgstr) writes the
  #   msgstr into the locale file of that page and locale. On success the
  #   updated entry is returned (msgid, msgstr, locale, page).
  # - Owned msgids only: the mutation can only update msgids already recorded
  #   in the page's locale files by the maintenance pass (extraction from the
  #   source). An unknown msgid fails with an explicit, sanitized error.
  #   Corollary: an empty msgstr is VALID - it returns the entry to the
  #   "untranslated" state, and reads already serve the source text in that
  #   case (CEO, 2026-12-11).
  # - An unknown page or a locale outside the configured set fails with an
  #   explicit, sanitized error; never a partial write.
  # - File integrity: the update preserves PO comments, entry order and
  #   format, the same rules as the maintenance pass (TK-39); the edit is
  #   visible to the read without any redeploy (the slice 1 read cache
  #   revalidates on disk change).
  # - Access guard (security): the mutation is DISABLED by default. It is
  #   exposed only when an editing token is configured, and every request must
  #   present that token, otherwise an explicit sanitized error that never
  #   leaks the token. A flat-file CMS exposing disk writes unguarded would be
  #   a monkey's paw - involuntary public exposure. The configuration variable
  #   name and how the request presents the token are implementation choices
  #   deliberately not specified; only the observable behavior is (disabled
  #   without configuration / refused without a token / accepted with the
  #   token), same convention as "the app is configured with the locales ...".
  # - Out of scope, no acceptance scenarios: creating or removing msgids,
  #   editing comments, bulk edits, history or undo.

  Translations live in the .po locale file of each page, maintained in step
  with the content. An editor can update one recorded translation through
  GraphQL; the new msgstr lands on disk and is served on the next read, while
  the file keeps its comments and its order. Because this writes to disk, the
  capability is off until an editing token is configured.

  Background:
    Given the app is configured with the locales "en", "fr" and "cs", "en" being the default locale

  Rule: The mutation updates the msgstr of a msgid the page already records

    @smoke
    Scenario: An editor updates a recorded translation and gets the updated entry back
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to "Notre cause" through the updateTranslation mutation
      Then the mutation succeeds
      And the updated entry is returned with the msgid "Our Mission", the msgstr "Notre cause", the locale "fr" and the page "about"

    Scenario: An edited translation is served without a redeploy
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the app is configured with an editing token
      And the request presents that editing token
      And the content of the page "about" has been queried in the locale "fr"
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to "Notre cause" through the updateTranslation mutation
      And the content of the page "about" is queried in the locale "fr" again
      Then the translated text "Notre cause" is served for the string "Our Mission"

    Scenario: Setting an empty msgstr returns the entry to untranslated
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the translation "Notre mission" for "Our Mission"
      And the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to an empty translation through the updateTranslation mutation
      And the content of the page "about" is queried in the locale "fr"
      Then the mutation succeeds
      And the locale file of the "about" page for the locale "fr" records the msgid "Our Mission" with an empty msgstr
      And the original text "Our Mission" is served for that string

  Rule: Only msgids recorded by the maintenance pass can be updated

    Scenario: Updating a msgid the page never recorded
      Given the "about" page presents the content string "Our Mission"
      And no locale file of the "about" page records "Join our team"
      And the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Join our team" on the page "about" for the locale "fr" is updated to "Rejoignez notre équipe" through the updateTranslation mutation
      Then the mutation fails with an error naming "Join our team" as not recorded by the "about" page
      And the locale file of the "about" page for the locale "fr" is unchanged, byte for byte

  Rule: An unknown page or locale fails explicitly, without a partial write

    Scenario: Updating a translation on a page that does not exist
      Given the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Our Mission" on the page "missing-page" for the locale "fr" is updated to "Notre mission" through the updateTranslation mutation
      Then the mutation fails with a NOT_FOUND error
      And the error names the page "missing-page"
      And the error reveals no file system path

    Scenario: Updating a translation in a locale the app was not configured with
      Given the "about" page presents the content string "Our Mission"
      And the locale file of the "about" page for the locale "fr" records the msgid "Our Mission"
      And the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Our Mission" on the page "about" for the locale "de" is updated to "Unsere Mission" through the updateTranslation mutation
      Then the mutation fails with an error naming the locale "de" as unsupported
      And the locale files of the "about" page are unchanged, byte for byte

  Rule: The update preserves the integrity of the locale file

    Scenario: Comments and entry order survive an update
      Given the "about" page presents, in reading order, the content strings "Our Mission" then "Our Team"
      And the locale files of the "about" page were created by the maintenance pass
      And the locale file of the "about" page for the locale "fr" contains the comment "# reviewed by the translator" above the entry for "Our Team"
      And the app is configured with an editing token
      And the request presents that editing token
      When the translation of "Our Team" on the page "about" for the locale "fr" is updated to "Notre équipe" through the updateTranslation mutation
      Then the mutation succeeds
      And the comment "# reviewed by the translator" still appears above the entry for "Our Team"
      And the msgids of the locale file of the "about" page for the locale "fr" appear in the order "Our Mission" then "Our Team"
      And the other entries of the locale file of the "about" page for the locale "fr" are unchanged

  Rule: The mutation is off until an editing token is configured

    Scenario: No editing token is configured, the mutation is not exposed
      Given the app is not configured with an editing token
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to "Notre mission" through the updateTranslation mutation
      Then the mutation fails with an error stating that translation editing is disabled

    Scenario: A request without an editing token is refused
      Given the app is configured with an editing token
      And the request presents no editing token
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to "Notre mission" through the updateTranslation mutation
      Then the mutation fails with an error stating the editing token is missing
      And the error never reveals the configured editing token

    Scenario: A request with a wrong editing token is refused
      Given the app is configured with an editing token
      And the request presents a wrong editing token
      When the translation of "Our Mission" on the page "about" for the locale "fr" is updated to "Notre mission" through the updateTranslation mutation
      Then the mutation fails with an error stating the editing token is invalid
      And the error never reveals the configured editing token
