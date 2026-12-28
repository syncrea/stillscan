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

### Requirement: Let other people test their phone

The site SHALL have a page that leads a person through scans on their own phone and gives them one self-contained file with the results. The page SHALL send nothing itself, SHALL NOT be linked or indexed, and SHALL put pictures into the file only when the person asks for it.

#### Scenario: Hand over the results

- **WHEN** a person has gone through the steps
- **THEN** they can share or save one HTML file that opens without a network and holds no picture unless they ticked the box

#### Scenario: The phone cannot scan

- **WHEN** the camera is refused, no page is found, or the page is loaded again in the middle
- **THEN** the person can go on, and the file names the step and the error code
