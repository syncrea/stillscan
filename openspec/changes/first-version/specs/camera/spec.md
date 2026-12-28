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

### Requirement: Limit the exposure time

The SDK SHALL keep the exposure time of live frames at or below a limit the app sets, at about the brightness that the camera's automatic mode gives a page and never much above it, wherever the browser lets a page set exposure time and ISO. Without a limit it SHALL leave the exposure to the camera.

#### Scenario: Enough light for the limit

- **WHEN** the app sets a limit of 10 ms and the camera offers manual exposure
- **THEN** the camera exposes automatically until a page is in view, and the live picture does not wait
- **AND** afterwards frames are exposed for at most 10 ms, with an ISO that gives about the same brightness

#### Scenario: Not enough light for the limit

- **WHEN** a reasonable ISO cannot make up for the short time, not even for a slightly darker page
- **THEN** the exposure time grows in steps, to about what automatic mode uses in dim light

#### Scenario: The light changes

- **WHEN** the page in view gets darker by more than half a stop, or brighter than automatic mode would make it
- **THEN** the exposure is corrected in few bounded steps
- **AND** no picture is taken by itself, and no frame is collected, while the brightness changes

#### Scenario: A page comes into view

- **WHEN** a white page appears on a dark desk, or a coloured one after a white one
- **THEN** the exposure does not change because of that

#### Scenario: A page is too bright

- **WHEN** a page comes into view in an exposure that is too long for it
- **THEN** no picture is taken by itself before the page is as bright as automatic mode would make it
- **AND** its brightness in the wrong exposure is not taken as a target

#### Scenario: No page is in view

- **WHEN** the phone is lowered to something dark between two pages
- **THEN** the exposure stays as it is
- **AND** automatic mode takes over only when the picture stays so dark or bright for seconds that no page could be found

#### Scenario: A capture is running

- **WHEN** the shutter has fired
- **THEN** exposure time and ISO stay the same until the picture is taken

#### Scenario: A browser without the settings

- **WHEN** the app sets a limit on an iPhone
- **THEN** the camera exposes automatically and no error is reported

#### Scenario: The camera does not follow

- **WHEN** the camera refuses the settings, or the picture does not change within about a second
- **THEN** the camera exposes automatically for the rest of the session
- **AND** the app receives a diagnostic with the reason

#### Scenario: Automatic mode comes back

- **WHEN** the scanner stops, the camera is switched, or the page is hidden
- **THEN** the camera is given back its automatic exposure
- **AND** the light is measured anew when the page is shown again, the torch is switched, or the phone is turned

### Requirement: Hand out upright frames

Every frame SHALL lie as the video element shows it, also in browsers that hand out the sensor's picture without its rotation and do not tell.

#### Scenario: Frames on their side

- **WHEN** a browser's frames are turned against the video and nothing says so
- **THEN** outline, page and the stages of an app get the upright picture

#### Scenario: Turn that cannot be told

- **WHEN** the picture is too even to compare, such as a blank wall
- **THEN** the frame is copied from the video element instead

#### Scenario: Phone turned while running

- **WHEN** the phone is turned, with or without an event
- **THEN** the turn is found out again

### Requirement: Recover from missing and black pictures

The SDK SHALL open the camera again by itself when no picture comes for 3 seconds after an interruption, or when a browser that loses its pictures delivers black ones. It SHALL do so at most 3 times a minute.

#### Scenario: No picture after an interruption

- **WHEN** the person comes back to the page and no picture arrives for 3 seconds
- **THEN** the same camera is opened again and the scanner goes on
- **AND** the app receives a diagnostic with the reason

#### Scenario: Another app has the camera

- **WHEN** the camera is muted because another app uses it
- **THEN** it is left alone

#### Scenario: Opening again does not help

- **WHEN** the camera was opened again 3 times within a minute and pictures are still missing
- **THEN** the app receives the code `camera-ended`

### Requirement: Release the camera

The SDK SHALL stop the camera when the app stops the scanner, and report when the camera ends by itself.

#### Scenario: The system takes the camera away

- **WHEN** the camera track ends while scanning
- **THEN** the app receives the code `camera-ended` and can start again
