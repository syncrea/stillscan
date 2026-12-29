# scanner-ui

## ADDED Requirements

### Requirement: Scan with one element

The UI package SHALL offer one element that covers the whole flow: live view, hints, capture, corner correction, review and pages.

#### Scenario: Plain HTML page

- **WHEN** a page adds the scanner element, a model and nothing else
- **THEN** a person can scan several pages
- **AND** the page receives the images in an event

### Requirement: Show when pages cannot be found yet

The scanner element SHALL say when the camera runs but pages cannot be found yet, with the progress when it is known, and SHALL say so once to screen readers. It SHALL start loading as soon as it can be seen, unless the app or the browser's data saving forbids it.

#### Scenario: Slow network

- **WHEN** the camera runs and the model needs more than 0.3 seconds
- **THEN** the hint says that the scanner is getting ready, and gives way to the usual hints afterwards

#### Scenario: Loading fails

- **WHEN** the model cannot be loaded
- **THEN** the viewfinder says that the shutter takes the whole picture, and offers to try again
- **AND** this stays until it works

### Requirement: Show when the phone may move

The scanner SHALL ask to hold still while a picture is being taken, and SHALL show and announce once that it is taken, before the page is ready.

#### Scenario: Picture taken

- **WHEN** the picture is taken and its page is not ready
- **THEN** the live picture is frozen without an outline, the hint says that the picture is taken, and the shutter is disabled
- **AND** a screen reader hears it once, and not again when the review opens

#### Scenario: Page fails

- **WHEN** the page cannot be made
- **THEN** the live picture comes back with the error

#### Scenario: Reduced motion

- **WHEN** the person prefers reduced motion
- **THEN** the picture freezes without a flash

### Requirement: Say when a page may be blurred

The review SHALL show a note when the page is marked as likely blurred. The app SHALL be able to replace its text.

#### Scenario: Page moved

- **WHEN** a page marked as likely blurred is reviewed
- **THEN** a note suggests to take it again if small print is hard to read

### Requirement: Rotate a page

The review SHALL have a button that rotates the page by a quarter clockwise. Every tap SHALL count, also while an earlier one is under way. The page SHALL NOT be kept before the last tap took effect. The app SHALL be able to replace the button's name and the spoken text.

#### Scenario: Fast taps

- **WHEN** a person taps the button three times quickly on a page that is not rotated
- **THEN** the page ends at 270 degrees
- **AND** the button that keeps the page is disabled until then

#### Scenario: Screen reader and keyboard

- **WHEN** the page was rotated
- **THEN** a screen reader hears once how the page is rotated now, also after several fast taps
- **AND** the focus stays on the button

#### Scenario: Rotation fails

- **WHEN** the last rotation fails
- **THEN** the error is shown as for a look that fails, and the page stays as it is
- **AND** the next tap counts from the rotation the page has

#### Scenario: Another page meanwhile

- **WHEN** another page is shown or the page is removed while a rotation is under way
- **THEN** nothing is announced for the old page, and the new page can be kept

#### Scenario: Corners of a rotated page

- **WHEN** a person corrects the corners of a rotated page
- **THEN** the corner editor shows the photo as it was taken
- **AND** the page is rotated as before afterwards

#### Scenario: Labels from before

- **WHEN** an app sets a complete set of labels without the new ones
- **THEN** the button and the spoken text are in English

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
