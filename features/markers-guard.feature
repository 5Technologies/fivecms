@markers-guard
Feature: Raw asterisks typed into a translation are warned about at startup
  A translator who hand-types markdown asterisks — "*bien*", "**structure**" —
  into a msgstr silently loses the emphasis: a msgstr holding no {em} or
  {strong} token is a valid zero-pair, and its raw markdown characters render
  as literal escaped text (frozen contract "roundtable-synthesis" on TK-85,
  §3.1 and §9.2; CEO live test of 2026-12-21, diagnosis
  "emphasis-live-repro-diagnosis" on TK-85). The startup maintenance pass must
  make the trap visible: for every locale-file entry whose msgid carries
  markers, whose msgstr is non-empty and holds no valid token, and whose
  msgstr shows an emphasis-shaped asterisk pattern, it logs one non-blocking
  warning line naming the locale file and the msgid. Purely additive: the
  warning never changes what the pass does, never logs per request, and the
  startup pass still never throws.

  # Mini-chain "msgstr raw-asterisk startup warning" — step 1 (Guy, TK-109).
  # RED BY DESIGN: the guard capability does not exist yet. Every scenario is
  # red on the missing capability — the step file probes it explicitly after
  # running the real pass — never on the harness, and no step is undefined.
  #
  # Profile "markers-guard" lives in cucumber.markers-guard.json, NOT in
  # cucumber.json (that file is byte-locked by the emphasis chain lock-guard
  # manifest at e16d3c6). Run it as:
  #   node --import tsx node_modules/@cucumber/cucumber/bin/cucumber.js \
  #     --config cucumber.markers-guard.json --profile markers-guard
  # Never combine it with the coherence or emphasis profiles in one process
  # (rule O3: separate profiles; some phrases are verbatim-duplicated across
  # step files on purpose, to keep the ubiquitous vocabulary).
  #
  # Deliberately NOT pinned here — they are the step-0 questions listed in the
  # TK-109 report: the exact "emphasis-shaped" detection rule (word borders),
  # whether malformed msgstrs warn, whether a msgstr with valid tokens and
  # leftover literal asterisks warns, and the exact wording and ordering of
  # the warning lines. Only the observables frozen by CEO decision card
  # a2e5b06d are asserted: one warning per flagged entry at startup, naming
  # its locale file and its msgid, deterministic across starts, silence
  # everywhere else, and startup never broken.

  Rule: A hand-typed emphasis shape in a token-less msgstr earns exactly one startup warning

    Scenario Outline: An emphasis-shaped msgstr holding no marker token is flagged
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "<msgstr>" for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the startup log holds exactly one warning about the entry "Livrez {em}bien{/em}.", naming its locale file

      Examples:
        | msgstr                             |
        | Livrez vite, mais livrez *bien*.   |
        | Livrez vite, mais livrez **bien**. |

  Rule: Legitimate translations stay silent — the zero-pair contract is untouched

    Scenario: A zero-pair msgstr without asterisks is a legitimate translation, not a warning
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "Livrez vite." for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the startup log holds no warning about the entry "Livrez {em}bien{/em}."

    Scenario: A marker msgid with an empty msgstr is an untranslated string, never a warning
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records an empty translation for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the startup log holds no warning about the entry "Livrez {em}bien{/em}."

    Scenario: A msgstr already carrying valid marker tokens is never flagged
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "Livrez vite, mais livrez {em}bien{/em}." for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the startup log holds no warning about the entry "Livrez {em}bien{/em}."

  Rule: Ordinary asterisks are not emphasis shapes — no false positives

    Scenario Outline: <why> stays silent
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "<msgstr>" for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the startup log holds no warning about the entry "Livrez {em}bien{/em}."

      Examples:
        | msgstr                          | why                                                           |
        | Le total est 5 * 3.             | a single spaced asterisk is not a pair                        |
        | Le rapport est 5 * 3 * 2.       | spaced asterisks around digits are arithmetic, not emphasis   |
        | Un identifiant snake*case*like. | asterisks glued inside a word are not emphasis borders        |

  Rule: One deterministic warning line per flagged entry, at startup only

    Scenario: Two flagged entries in one file earn one warning line each, and nothing else warns
      Given the "shipping" page presents the paragraphs "Livrez *bien*." and "La **structure** importe."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "Livrez vite, mais livrez *bien*." for the msgid "Livrez {em}bien{/em}."
      And the same locale file already records the translation "Le plan tient sa *structure*." for the msgid "La {strong}structure{/strong} importe."
      When the app starts
      Then the startup log holds exactly one warning about the entry "Livrez {em}bien{/em}."
      And the startup log holds exactly one warning about the entry "La {strong}structure{/strong} importe."
      And the startup log holds no warning about any other recorded entry

    Scenario: Every start repeats the same warning lines, in the same order
      Given the "shipping" page presents the paragraphs "Livrez *bien*." and "La **structure** importe."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "Livrez vite, mais livrez *bien*." for the msgid "Livrez {em}bien{/em}."
      And the same locale file already records the translation "Le plan tient sa *structure*." for the msgid "La {strong}structure{/strong} importe."
      And the app already started once
      When the app starts
      Then the startup log repeats exactly the warning lines of the previous start, in the same order

  Rule: The guard never breaks the startup pass

    # Whether a malformed msgstr (unclosed, stray closer, crossing or empty
    # pair — already in source fallback per §3.4) also earns a warning is a
    # step-0 question, deliberately not pinned. What IS pinned: pathological
    # msgstrs can never make startup throw, and they never change what the
    # pass keeps on disk.
    Scenario: A pathological malformed msgstr cannot break the startup pass
      Given the "shipping" page presents the paragraph "Livrez *bien*."
      And the locale file of the "shipping" page for the locale "fr" already records the translation "Livrez {em}bien {strong}vite{/em} vite{/strong}." for the msgid "Livrez {em}bien{/em}."
      When the app starts
      Then the app reports no maintenance failure
      And the locale file of the "shipping" page for the locale "fr" still records the translation "Livrez {em}bien {strong}vite{/em} vite{/strong}." for the msgid "Livrez {em}bien{/em}."
