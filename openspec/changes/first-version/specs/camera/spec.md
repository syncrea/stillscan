# camera

## ADDED Requirements

### Requirement: Start the camera

The SDK SHALL open the rear camera in a video element the app provides, asking for the best resolution on offer, and report the granted size.

#### Scenario: Permission granted

- **WHEN** the app starts the scanner and the person allows the camera
- **THEN** the live picture runs in the app's video element
- **AND** the result contains the granted width and height

#### Scenario: Permission refused

- **WHEN** the person refuses the camera
- **THEN** starting fails with the code `permission-denied`
- **AND** no exception is thrown

### Requirement: Require enough resolution

The SDK SHALL refuse a camera whose short side is under 1080 pixels unless the app sets a lower minimum.

#### Scenario: Camera too small

- **WHEN** the camera grants 1280 x 720 and the app set no minimum
- **THEN** starting fails with `resolution-too-low` and the granted size
- **AND** the camera is released

#### Scenario: App lowers the minimum

- **WHEN** the app sets a minimum short side of 720 and the camera grants 1280 x 720
- **THEN** the scanner starts

### Requirement: Switch cameras

The SDK SHALL list the available cameras after permission was given and switch between them without a new scanner.

#### Scenario: Switch while running

- **WHEN** the app picks another camera from the list
- **THEN** the live picture continues with that camera and the granted size is reported again

### Requirement: Release the camera

The SDK SHALL stop the camera when the app stops the scanner, and report when the camera ends by itself.

#### Scenario: The system takes the camera away

- **WHEN** the camera track ends while scanning
- **THEN** the app receives the code `camera-ended` and can start again
