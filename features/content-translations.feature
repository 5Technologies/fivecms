@content @target
Feature: Fetching and updating content translations (target behavior - not yet implemented)
  # NOT YET IMPLEMENTED. Locale data exists under src/data/locales/*.po
  # (English-first, empty msgstr), but no query, mutation or resolver reads
  # it today. These scenarios are the specification to build against, not a
  # description of current behavior. Do not treat them as live.

  Content strings should be served in the reader's locale, and an editor
  should be able to update a translation so the locale file durably records
  it: the .po files stay the storage of record.

  Rule: Strings are served in the requested locale

    Scenario: A translated string is fetched in its locale
      Given a content string has a translation recorded for the locale "fr"
      When that string is requested in the locale "fr"
      Then the translated text is served

    Scenario: A missing translation falls back to the source text
      # Assumption (TK-38 review): source-text fallback; to be confirmed by
      # the CEO when the capability is scheduled.
      Given a content string has no translation recorded for the locale "fr"
      When that string is requested in the locale "fr"
      Then the original text is served

  Rule: Translation updates are recorded durably

    Scenario: An updated translation is written to the locale file
      When the translation of a content string is updated for the locale "fr"
      Then the locale file of the content records the new value for "fr"
      And later requests in the locale "fr" serve the updated text
