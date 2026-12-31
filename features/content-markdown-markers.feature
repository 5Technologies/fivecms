@content @markdown-markers
Feature: Exposing markdown markers through an additive content projection (target behavior - not yet implemented)
  A section's rawSection carries Markdown. The existing flat text/paragraph
  fields, marks, nodeText, blockMsgid and translated-read behavior remain
  unchanged. Each heading, paragraph and list item also exposes a separate
  markdownText: String! projection so the visual layer can choose flattened
  or Markdown presentation. This stage does not convert Markdown to HTML.

  # NOT YET IMPLEMENTED. These scenarios specify the additive contract; they
  # are not a description of the current parser. The current schema has no
  # markdownText field, so projection scenarios are red until implementation.
  #
  # Contract decisions proposed for COL's upstream review:
  # - markdownText is non-null on HeadingElement, FiveParagraphElement and
  #   ListItemElement. An element with no own content uses an empty string,
  #   never null. Existing text/paragraph and marks keep their current meaning;
  #   marks offsets remain offsets in flat text, never in markdownText.
  # - Heading and paragraph markdownText contains inline Markdown only. A list
  #   item markdownText contains its own non-list blocks, separated by one
  #   blank line, and excludes nested lists; each nested item has its own
  #   markdownText. Heading prefixes and list bullets are structural and are
  #   not included. Thus a multi-block list item has a Markdown block boundary
  #   while its historical flat text remains byte-identical.
  # - The projection is canonical Markdown serialized from the parsed inline
  #   tree, not a byte-for-byte copy of rawSection. Emphasis and strong remain
  #   literal Markdown markers; Markdown-significant characters that are literal
  #   text are escaped so they cannot become markup. rawMarkdown remains the
  #   verbatim source of truth.
  # - A source read derives markdownText from the source tree. A translated read
  #   derives it from the already translated tree: existing {em}/{strong}
  #   translation tokens become Markdown markers, while a flat msgstr remains
  #   literal text and is escaped in markdownText. Missing or empty translations
  #   fall back to the source projection.
  # - Markdown is language-independent. Custom {me}{/em} brace markup is not a
  #   supported source grammar in this stage and is not promoted to emphasis;
  #   only the existing gettext {em}/{strong} tokens have translated semantics.
  # - List bullets remain listKind/position structure, never text content.
  #
  # Executable layer: features/step_definitions/content-markdown-markers.steps.ts.
  # Not wired into cucumber.json (a byte-frozen lock of the emphasis chain):
  # run standalone with cucumber-js, importing only this feature and its step
  # file (see the step file header for the exact command).

  Rule: Inline markers are preserved in the additive Markdown projection

    @smoke
    Scenario: A heading keeps its emphasis and strong markers
      Given a page "article" is declared as:
        """
        --"Hero

        ## Ship *carefully*, ship **fast**

        "--
        """
      When the markdown projection of the "Hero" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type           | flat                       | markdown                   |
        | heading level 2 | Ship carefully, ship fast | Ship *carefully*, ship **fast** |

    Scenario: A paragraph keeps its emphasis and strong markers
      Given a page "article" is declared as:
        """
        --"Hero

        We publish every change through a chain that preserves *emphasis* and **strong** structure.

        "--
        """
      When the markdown projection of the "Hero" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type      | flat                                                                 | markdown                                                                 |
        | paragraph | We publish every change through a chain that preserves emphasis and strong structure. | We publish every change through a chain that preserves *emphasis* and **strong** structure. |

    Scenario: A list item keeps its inline markers
      Given a page "article" is declared as:
        """
        --"Facts

        * Emphasized *list items* are strings of their own
        * And plain list items sit alongside them

        "--
        """
      When the markdown projection of the "Facts" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type      | flat                                            | markdown                                        |
        | list item | Emphasized list items are strings of their own | Emphasized *list items* are strings of their own |
        | list item | And plain list items sit alongside them         | And plain list items sit alongside them          |
      And the items come back as part of an unordered list

    Scenario: A nested list item keeps its inline markers
      Given a page "article" is declared as:
        """
        --"Faq

        - Fast *moving*
          - Startup **fast**
          - Rendering

        "--
        """
      When the markdown projection of the "Faq" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type      | flat        | markdown        |
        | list item | Fast moving | Fast *moving* |
      And the nested projections of the list item "Fast moving" are:
        | flat        | markdown       |
        | Startup fast | Startup **fast** |
        | Rendering   | Rendering      |
      And no nested item is served as a top-level item of the "Faq" section

    Scenario: An ordered list item keeps its strong markers
      Given a page "article" is declared as:
        """
        --"Steps

        1. Install *carefully*
        2. Run **fast**

        "--
        """
      When the markdown projection of the "Steps" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type      | flat             | markdown         |
        | list item | Install carefully | Install *carefully* |
        | list item | Run fast         | Run **fast**     |
      And the items come back as part of an ordered list

  Rule: Plain text and the flat contract are unchanged

    Scenario: A section without markers is served exactly as authored
      Given a page "article" is declared as:
        """
        --"Plain

        # About Our Company

        We are a team.

        - Fast
        - Reliable

        "--
        """
      When the elements of the "Plain" section of the page "article" are queried
      Then the elements are, in order:
        | type      | content                     |
        | heading   | level 1 "About Our Company" |
        | paragraph | We are a team.              |
        | list item | Fast                        |
        | list item | Reliable                    |
      And the items come back as part of an unordered list

    Scenario: Plain content has the same text in both projections
      Given a page "article" is declared as:
        """
        --"Plain

        # About Our Company

        We are a team.

        - Fast

        "--
        """
      When the markdown projection of the "Plain" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type           | flat              | markdown          |
        | heading level 1 | About Our Company | About Our Company |
        | paragraph      | We are a team.    | We are a team.    |
        | list item      | Fast              | Fast              |

  Rule: The element structure is preserved

    Scenario: Markers do not change levels, kinds, positions or order
      Given a page "article" is declared as:
        """
        --"Mixed

        ### Ship *carefully*

        Plain paragraph.

        1. Install **fast**
        2. Run *smoothly*

        "--
        """
      When the markdown projection of the "Mixed" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type           | flat              | markdown          |
        | heading level 3 | Ship carefully    | Ship *carefully*  |
        | paragraph      | Plain paragraph.  | Plain paragraph.  |
        | list item      | Install fast      | Install **fast**  |
        | list item      | Run smoothly      | Run *smoothly*    |
      And the items come back as part of an ordered list

  Rule: List bullets are structure, never text

    Scenario: An asterisk bullet does not leak into either projection
      Given a page "article" is declared as:
        """
        --"Facts

        * Fast
        * Reliable

        "--
        """
      When the markdown projection of the "Facts" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type      | flat   | markdown |
        | list item | Fast   | Fast     |
        | list item | Reliable | Reliable |
      And no list item text of the "Facts" section carries a bullet marker
      And no list item markdown projection of the "Facts" section carries a bullet marker

  Rule: No HTML conversion at this stage

    Scenario: Markdown projections carry markers, not HTML tags
      Given a page "article" is declared as:
        """
        --"Hero

        ## Ship *carefully*, ship **fast**

        "--
        """
      When the markdown projection of the "Hero" section of the page "article" is queried
      Then the elements and their markdown projections are, in order:
        | type           | flat                       | markdown                   |
        | heading level 2 | Ship carefully, ship fast | Ship *carefully*, ship **fast** |
      And the markdown projections of the "Hero" section carry no HTML tag

  Rule: The raw section keeps its markers

    Scenario: The raw section still holds the authored markdown
      Given a page "article" is declared as:
        """
        --"Hero

        ## Ship *carefully*, ship **fast**

        We publish every change through a chain that preserves *emphasis* and **strong** structure.

        "--
        """
      When the elements of the "Hero" section of the page "article" are queried
      Then the raw section of the "Hero" section still carries the authored line "## Ship *carefully*, ship **fast**"

  Rule: Source and translated reads use their respective trees

    Scenario: A marker-aware translation projects translated Markdown markers
      Given a page "news" is declared as:
        """
        --"News

        Breaking changes at the *universe* scale.

        "--
        """
      And the locale file of the "news" page for the locale "fr" contains translation "Des changements majeurs {em}dans l'univers{/em}." for key "Breaking changes at the {em}universe{/em} scale."
      When the markdown projection of the "News" section of the page "news" is queried in the locale "fr"
      Then the paragraph projection has flat text "Des changements majeurs dans l'univers." and markdown text "Des changements majeurs *dans l'univers*."
      And the paragraph projection marks "dans l'univers" as emphasis

    Scenario: A flat translation keeps Markdown-significant characters literal
      Given a page "facts" is declared as:
        """
        --"Facts

        - Fast

        "--
        """
      And the locale file of the "facts" page for the locale "fr" contains translation "Not *so* fast" for key "Fast"
      When the markdown projection of the "Facts" section of the page "facts" is queried in the locale "fr"
      Then the first list item projection has flat text "Not *so* fast" and markdown text "Not \*so\* fast"
      And the first list item projection carries no inline marks

    Scenario: A missing translation falls back to the source projection
      Given a page "article" is declared as:
        """
        --"Hero

        ## Ship *carefully*

        "--
        """
      And the locale file of the "article" page for the locale "fr" contains translation "" for key "Ship {em}carefully{/em}"
      When the markdown projection of the "Hero" section of the page "article" is queried in the locale "fr"
      Then the heading projection has flat text "Ship carefully" and markdown text "Ship *carefully*"

  Rule: Markdown markers are independent of content language

    Scenario Outline: Inline markers survive in any content language
      Given a page "article" is declared as:
        """
        --"Hero

        ## <source>

        "--
        """
      When the markdown projection of the "Hero" section of the page "article" is queried
      Then the heading projection has flat text "<flat>" and markdown text "<markdown>"

      Examples:
        | source                              | flat                         | markdown                            |
        | Ship *carefully*, ship **fast**     | Ship carefully, ship fast    | Ship *carefully*, ship **fast**     |
        | Lancer *prudemment*, **rapidement** | Lancer prudemment, rapidement | Lancer *prudemment*, **rapidement** |
        | Spustit *opatrně*, **rychle**       | Spustit opatrně, rychle      | Spustit *opatrně*, **rychle**       |

  Rule: Custom brace markup is outside the source Markdown grammar

    Scenario: Custom brace markup is not promoted to emphasis
      Given a page "custom" is declared as:
        """
        --"Custom

        Ship {me}carefully{/em}.

        "--
        """
      When the markdown projection of the "Custom" section of the page "custom" is queried
      Then the paragraph projection has flat text "Ship {me}carefully{/em}." and markdown text "Ship {me}carefully{/em}."
      And the paragraph projection carries no inline marks

  Rule: A list item projection preserves its own block structure

    Scenario: Multiple blocks stay in the item while nested lists stay separate
      Given a page "article" is declared as:
        """
        --"Facts

        - First *paragraph*

          Second **paragraph**
          - Nested *item*

        "--
        """
      When the markdown projection of the "Facts" section of the page "article" is queried
      Then the first list item projection has flat text "First paragraphSecond paragraph"
      And the first list item markdown projection is:
        """
        First *paragraph*

        Second **paragraph**
        """
      And the nested projections of the list item "First paragraphSecond paragraph" are:
        | flat         | markdown      |
        | Nested item  | Nested *item* |
