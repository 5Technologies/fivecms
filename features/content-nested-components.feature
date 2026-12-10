@content
Feature: Getting nested components, depth-bounded
  A component's section may declare nested components separated by
  dividers (---). The children of a component are served through its
  children field, bounded by a requested depth so no query can expand
  nesting without limit.

  # The depth budget is enforced by the API: without an explicit depth the
  # default budget of 3 applies; a depth of 0 or less serves no children;
  # each level consumes one unit of the budget.

  Rule: Dividers inside a component section declare its children

    @smoke
    Scenario: The description cards of the about page are its children
      When the children of the component "Description" of the "about" page are queried with a depth of 2
      Then two child components are returned
      And they hold the headings "Heading 3 card 1" and "Heading 3 card 2" in order

    Scenario: Children are served under the default depth budget
      When the children of the component "Description" of the "about" page are queried
      Then two child components are returned

  Rule: The requested depth bounds the recursion

    Scenario Outline: A depth of zero or less serves no children
      When the children of the component "Description" of the "about" page are queried with a depth of <depth>
      Then no children are returned
      Examples:
        | depth |
        | 0 |
        | -1 |
