@page @target
Feature: Fetching a structured page with SEO (target behavior - not yet implemented)
  # NOT YET IMPLEMENTED. page.graphql declares Page/SEOInput/OpenGraph, but
  # no Query field, resolver or data pipeline serves them. These scenarios
  # are the specification to build against, not a description of current
  # behavior. Do not treat them as live.

  A page should be fetchable as a single structured object — id, title,
  description, slug, content — together with its SEO and Open Graph metadata,
  so a consumer does not have to assemble them from several fields.

  Rule: A page is fetched as one structured object

    Scenario: The structured page is served
      Given a page exists with a title "About Us", a description and a slug "/about"
      When that page is fetched as a Page
      Then its id, title, description, slug and content are served together

  Rule: SEO metadata is exposed with the page

    Scenario: Declared SEO fields are served
      Given a page declares an SEO title and description
      When that page is fetched with its SEO field
      Then the SEO title and description are served

    Scenario: Open Graph fields are served
      Given a page declares an Open Graph image, title, description and url
      When that page is fetched with its SEO field
      Then the Open Graph image, title, description and url are served
