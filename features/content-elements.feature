@content
Feature: Getting typed content elements
  A section's content is exposed as typed elements: headings come back with
  their level and text, paragraphs as their text. Each element resolves to
  exactly one element type, so consumers never re-parse Markdown to tell a
  heading from a paragraph.

  Rule: Each content block becomes one typed element

    @smoke
    Scenario: A heading keeps its level and text
      When the elements of the "Hero" section of the "about" page are queried
      Then the first element is a heading of level 1 titled "About Our Company"

    Scenario: A paragraph comes back as its text
      When the elements of the "Hero" section of the "about" page are queried
      Then the second element is a paragraph reading "We are a team dedicated to building flexible content management solutions."

    Scenario: Elements keep their source order
      Given a page "article" declared as:
        """
        --"Body

        ## Section one

        First paragraph.

        ## Section two

        Second paragraph.

        "--
        """
      When the elements of the "Body" section of the page "article" are queried
      Then the elements are, in order:
        | type      | content             |
        | heading   | level 2 "Section one" |
        | paragraph | First paragraph.      |
        | heading   | level 2 "Section two" |
        | paragraph | Second paragraph.     |
