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

### Requirement: Right corners on the finished page

The SDK SHALL look for the corners again in the captured picture and place them on the paper's edges. It SHALL NOT accept a corner that is far from where the live picture showed it.

#### Scenario: The hand moved before the shutter

- **WHEN** the page lies elsewhere in the captured picture than in the last live one
- **THEN** the page is cut out along its edges in the captured picture

#### Scenario: The model misplaces one corner

- **WHEN** one corner is found more than 8 % of the page's long side away from its live position, and the other three are near theirs
- **THEN** that corner moves to its live position, shifted like the other three
