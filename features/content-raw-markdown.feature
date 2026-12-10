@content
Feature: Reading the raw markdown of a page
  Every page exposes its source exactly as written on disk: rawMarkdown is
  the untouched authoring text — frontmatter and component markers
  included — read from the file at query time.

  Rule: The raw markdown is the untouched source

    @smoke
    Scenario: A declared page source is served verbatim
      Given a page "drafts" declared as:
        """
        ---
        title: Drafts
        ---

        --"Hero

        # Draft notes

        Work in progress.

        "--
        """
      When the raw markdown of the page "drafts" is queried
      Then the source is served exactly as declared, frontmatter and component markers included

    Scenario: The about page source is served verbatim
      When the raw markdown of the "about" page is queried
      Then the source contains its "Hero" and "Description" component markers as authored

  Rule: The source on disk is the single truth

    Scenario: Edits on disk are reflected without a redeploy
      Given the raw markdown of the "about" page has been queried
      When the source of the "about" page is edited on disk to add a paragraph
      And the raw markdown of the "about" page is queried again
      Then the added paragraph appears in the raw markdown
