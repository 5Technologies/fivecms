@content
Feature: Reading the sections of a page
  A page is decomposed into the components its author marked with component
  markers: an opening marker --"ComponentName and a closing marker "--.
  Sections come back in source order, each carrying its name, its raw
  section and its elements.

  # rawSection is the section's content re-rendered without the component
  # markers (normalized Markdown), not the verbatim slice of the file; the
  # verbatim source lives in rawMarkdown (features/content-raw-markdown.feature).

  Rule: Marked components come back in source order

    @smoke
    Scenario: The about page serves its two components
      When the sections of the "about" page are queried
      Then two sections are returned, named "Hero" then "Description"
      And each section carries its name, its raw section and its elements

    Scenario: A component's raw section excludes the component markers
      When the sections of the "about" page are queried
      Then the "Hero" section's raw section holds its heading and paragraph, markers stripped

  Rule: Content without markers is not lost

    Scenario: Unmarked content is gathered into one generic component
      Given a page "plain" declared as:
        """
        # Just a heading

        Some unmarked text.
        """
      When the sections of the page "plain" are queried
      Then one section is returned, named "GenericComponent", carrying the unmarked content

    Scenario: A page with no content declares no sections
      Given a page "blank" declared as:
        """
        ---
        title: Blank
        ---
        """
      When the sections of the page "blank" are queried
      Then no section is returned
