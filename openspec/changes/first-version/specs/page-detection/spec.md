# page-detection

## ADDED Requirements

### Requirement: Find the page

The SDK SHALL report the four corners of the page in view with a confidence, or that there is no page.

#### Scenario: No page in view

- **WHEN** the camera shows a scene without a document
- **THEN** the state says that no page was found
- **AND** no corners are reported

### Requirement: Keep the page responsive

Detection SHALL run outside the page's main thread and work on the newest frame, skipping frames it has no time for.

#### Scenario: Slow device

- **WHEN** one detection takes longer than the time between two frames
- **THEN** the frames in between are skipped and closed
- **AND** no queue builds up

### Requirement: Use the model the app passes

The SDK SHALL run any model that comes with a valid model definition, and load it only from the URL in that definition.

#### Scenario: Self-hosted model

- **WHEN** the app passes the DocAligner model with its own URL
- **THEN** the model file is requested from that URL and from nowhere else

#### Scenario: Model cannot be loaded

- **WHEN** the model file is missing
- **THEN** the scanner reports the code `model-load-failed`
- **AND** the camera still runs, so that a person can take the picture by hand and set the corners
