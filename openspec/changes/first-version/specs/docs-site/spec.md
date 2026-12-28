# docs-site

## ADDED Requirements

### Requirement: Explain and demonstrate

The site SHALL offer a landing page, a guide, a component page with a theme editor, an API reference generated from the source, and a page to try the scanner.

#### Scenario: Try it from a desktop

- **WHEN** a visitor opens the try-it page on a desktop
- **THEN** they can import a sample document or continue on their phone with a QR code

### Requirement: Keep the visitor's documents private

The site SHALL process every scan in the visitor's browser and SHALL NOT load anything from other hosts.

#### Scenario: Scan on the site

- **WHEN** a visitor scans a page
- **THEN** no request contains the image or data derived from it
