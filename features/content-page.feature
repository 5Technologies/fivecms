@content
Feature: Fetching a single page
  The content query serves one page of the site: the page addressed by a
  content-root-relative path, composed with its raw markdown, its
  frontmatter and its sections (e.g. the "about" page).

  # Convention: a page is addressed by its directory inside the content
  # root; the page.md file name is implicit and never needs to be asked
  # for. Unknown or unsafe paths fail with clean, sanitized errors,
  # mirroring the nav contract (features/nav.feature).

  Rule: A page is addressed relative to the content root

    @smoke
    Scenario: The about page is fetched by its directory
      When the content of the page "about" is queried
      Then the page is served with the path "about/page.md"
      And the page carries its raw markdown, its frontmatter and its sections

    Scenario: The home page is addressed by the content root itself
      When the content of the page "." is queried
      Then the page is served with the path "page.md"

  Rule: An unknown page is rejected

    Scenario: Querying a page that does not exist
      When the content of the page "missing-page" is queried
      Then the query fails with a NOT_FOUND error
      And the error names the page "missing-page"
      And the error reveals no file system path

    Scenario: The page source exists but cannot be read
      Given the source file of the "about" page exists but is unreadable
      When the content of the page "about" is queried
      Then the query fails with an error stating the "about" page cannot be read
      And the error reveals no file system path

  Rule: An unsafe path is rejected

    Scenario Outline: Paths escaping the content root are refused
      When the content of the page "<path>" is queried
      Then the query fails with a BAD_USER_INPUT error
      And the error reveals no file system path
      Examples:
        | path |
        | ../secret |
        | ../../../../etc |
        | /etc/passwd |
