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

- **WHEN** the app passes a ready-made model with a URL of its own
- **THEN** the model file is requested from that URL and from nowhere else

#### Scenario: Model cannot be loaded

- **WHEN** the model file is missing
- **THEN** the scanner reports the code `model-load-failed`
- **AND** the camera still runs, so that a person can take the picture by hand and set the corners

### Requirement: Tell whether pages can be found yet

The SDK SHALL tell in every snapshot whether finding pages is not loaded, loading, ready or failed. While loading it SHALL give the share that is downloaded, but only when it knows the uncompressed size. It SHALL give no hint before the first look at a picture. An app SHALL be able to load the model before the camera starts, and to try again after a failure.

#### Scenario: Slow network

- **WHEN** the camera runs and the model is still loading
- **THEN** the snapshot says `loading`, also while the model is being started after the download
- **AND** there is no hint that no page is in view

#### Scenario: Compressed file of unknown size

- **WHEN** the server sends a file compressed and nobody told its real size
- **THEN** no progress is given

#### Scenario: Download stalls

- **WHEN** nothing arrives for 20 seconds, or the connection breaks
- **THEN** the snapshot says `failed`
- **AND** loading can be tried again without starting the camera anew

#### Scenario: Picture before the model is there

- **WHEN** a person takes a picture while the model is loading
- **THEN** the picture is taken at once, and its page is found when the model is there
- **AND** after 15 seconds, or when loading fails, the page is the whole picture

### Requirement: Right corners on the finished page

The SDK SHALL look for the corners again in the captured picture and place them on the paper's edges. It SHALL NOT accept a corner that is far from where the live picture showed it.

#### Scenario: The hand moved before the shutter

- **WHEN** the page lies elsewhere in the captured picture than in the last live one
- **THEN** the page is cut out along its edges in the captured picture

#### Scenario: The model misplaces one corner

- **WHEN** one corner is found more than 8 % of the page's long side away from its live position, and the other three are near theirs
- **THEN** that corner moves to its live position, shifted like the other three
