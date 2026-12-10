@content
Feature: Listing every page
  The contents query enumerates the pages of the site: every markdown page
  under the content root, each addressed by a content-root-relative path,
  never by a server file system path.

  Rule: The content root is enumerated page by page

    @smoke
    Scenario: Every page of the content root is listed
      When all contents are queried
      Then the page "page.md" is listed
      And the page "about/page.md" is listed

    Scenario: Pages in nested directories are listed at their relative path
      Given the content root also holds a page "team/founder/page.md"
      When all contents are queried
      Then the page "team/founder/page.md" is listed with its raw markdown

  Rule: Only markdown pages are content

    Scenario: Files that are not markdown are never listed
      Given the content root also holds the file "assets/logo.svg"
      When all contents are queried
      Then no page is listed for "assets/logo.svg"

    Scenario: An empty content root yields no pages
      Given the content root holds no markdown file
      When all contents are queried
      Then no page is listed

  Rule: Listed paths never disclose the server file system

    Scenario: Listed paths stay relative to the content root
      When all contents are queried
      Then every listed page path is relative to the content root
      And no listed path reveals where the content root lives on the server
