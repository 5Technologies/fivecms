@nav
Feature: Named navigation queries
  The nav query serves the site's menus: it returns the items of a named
  navigation, faithfully and in order, exactly as declared in that
  navigation's YAML source file (e.g. the "header" navigation).

  # Decision (TK-8): querying an unknown navigation name fails with a clean
  # NOT_FOUND error instead of returning an empty list, mirroring the
  # existing content contract (content not found -> NOT_FOUND, sanitized
  # messages). A typo must not silently remove a menu from the site. An
  # empty list is reserved for a navigation whose source exists and
  # declares no items.

  Rule: A known navigation returns its items, faithful to its source

    @smoke
    Scenario: The header navigation is served in source order
      When the navigation "header" is queried
      Then the navigation contains 3 items
      And the items are, in order:
        | title | slug   | url     |
        | Home  | /      | /#home  |
        | About | /about | /#about |
        | Blog  | /blog  | /#blog  |

    Scenario: Every returned item carries its required fields
      When the navigation "header" is queried
      Then every navigation item has a non-empty id, title, slug and url

    Scenario: A simple navigation item has no children
      When the navigation "header" is queried
      Then no navigation item has children

    Scenario: A navigation with nested items returns its children
      Given a navigation "footer" declared as:
        """
        - title: Legal
          slug: /legal
          url: /legal
          children:
            - title: Terms
              slug: /legal/terms
              url: /legal/terms
            - title: Privacy
              slug: /legal/privacy
              url: /legal/privacy
        """
      When the navigation "footer" is queried
      Then the navigation contains 1 item
      And the item "Legal" has the children:
        | title   | url            |
        | Terms   | /legal/terms   |
        | Privacy | /legal/privacy |

    Scenario: A navigation source that declares no items
      Given a navigation "blank" declared as:
        """
        []
        """
      When the navigation "blank" is queried
      Then the navigation contains 0 items

  Rule: An unknown navigation is rejected

    Scenario: Querying a navigation that does not exist
      When the navigation "main-menu" is queried
      Then the query fails with a NOT_FOUND error
      And the error names the unknown navigation "main-menu"
      And the error reveals no file system path

  Rule: A broken navigation source fails cleanly

    Scenario: The navigation source file is missing
      Given the source file of the navigation "events" is missing
      When the navigation "events" is queried
      Then the query fails with a NOT_FOUND error
      And the error reveals no file system path

    Scenario: The navigation source is not valid YAML
      Given a navigation "partners" declared as:
        """
        - title: Acme
          slug: [unclosed
        """
      When the navigation "partners" is queried
      Then the query fails with an error stating the navigation "partners" is unusable
      And the error reveals no file system path and no raw parser output
