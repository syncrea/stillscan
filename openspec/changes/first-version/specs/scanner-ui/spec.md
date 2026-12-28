# scanner-ui

## ADDED Requirements

### Requirement: Scan with one element

The UI package SHALL offer one element that covers the whole flow: live view, hints, capture, corner correction, review and pages.

#### Scenario: Plain HTML page

- **WHEN** a page adds the scanner element, a model and nothing else
- **THEN** a person can scan several pages
- **AND** the page receives the images in an event

### Requirement: Take on the app's look

Every colour, radius, space and font of the components SHALL come from a documented design token.

#### Scenario: Brand colour

- **WHEN** the app sets the brand token
- **THEN** all colours derived from it change without further settings

### Requirement: Take on the app's words

Every visible or spoken text SHALL come from a `labels` object the app can set, whole or in part. The package SHALL ship English defaults only.

#### Scenario: Own wording

- **WHEN** the app sets only the label for `hold-still`
- **THEN** the components show and announce that label
- **AND** all other texts stay in English

### Requirement: Work for everyone

The components SHALL be usable with a keyboard and a screen reader, and SHALL respect reduced motion.

#### Scenario: Correct a corner with the keyboard

- **WHEN** a corner handle has focus and an arrow key is pressed
- **THEN** the corner moves and its position is announced
