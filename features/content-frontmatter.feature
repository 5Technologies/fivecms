@content
Feature: Reading the frontmatter of a page
  A page's YAML frontmatter is served as a JSON mapping: exactly the values
  the author declared, at any nesting depth, and nothing else — neither the
  parser's internal wrapper nor the page body.

  Rule: Declared values round-trip faithfully

    @smoke
    Scenario: Nested frontmatter values are served as declared
      Given a page "specs" declared as:
        """
        ---
        title: Specs
        draft: false
        rank: 7
        tags:
          - alpha
          - 42
        nested:
          author:
            name: Ada
        ---
        """
      When the frontmatter of the page "specs" is queried
      Then the frontmatter is exactly the declared mapping

    Scenario: The about page serves its declared title and description
      When the frontmatter of the "about" page is queried
      Then the frontmatter reads title "About Us" and description "Learn more about our company"

    Scenario: A page without frontmatter has an empty mapping
      Given a page "plain" declared as:
        """
        # Just a heading
        """
      When the frontmatter of the page "plain" is queried
      Then the frontmatter is empty

    Scenario: Dates are served as ISO 8601 strings
      Given a page "journal" declared as:
        """
        ---
        publishedAt: 2024-05-17
        modifiedAt: 2024-05-17T09:30:00Z
        ---
        """
      When the frontmatter of the page "journal" is queried
      Then the date values are served as ISO 8601 strings, never as live dates

  Rule: Only the declared mapping crosses the API boundary

    Scenario: The parser wrapper and the page body never leak
      When the frontmatter of the "about" page is queried
      Then the mapping exposes none of the parser's internal wrapper keys
      And the mapping never embeds the page's raw body

  Rule: Values JSON cannot represent are rejected cleanly

    Scenario Outline: Non-finite numbers never reach the client
      Given a page "broken" declared as:
        """
        ---
        score: <yaml>
        ---

        --"Hero

        # Broken

        "--
        """
      When the frontmatter of the page "broken" is queried
      Then the query fails with an INVALID_JSON_VALUE error
      And the corrupt value is never served
      Examples:
        | yaml |
        | .nan |
        | .inf |
        | -.inf |
