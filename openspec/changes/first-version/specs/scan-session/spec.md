# scan-session

## ADDED Requirements

### Requirement: Say what is wrong

While the camera runs, the SDK SHALL report at most one hint at a time as a typed code.

#### Scenario: Several problems at once

- **WHEN** the scene is dark and no page is in view
- **THEN** only the hint with the higher priority is reported

#### Scenario: A dark page with little noise

- **WHEN** a page is darker than the limit, but a frame of it has no more noise than a good picture may have
- **THEN** the hint is not `too-dark`, and the page is captured by itself
- **AND** a page darker than half the limit stays `too-dark`

### Requirement: Capture automatically

The SDK SHALL capture by itself once the page has been steady for a set time, if auto-capture is on.

#### Scenario: Steady page

- **WHEN** the corners stay within the tolerance for the set time
- **THEN** a capture starts

#### Scenario: Page moves in the pictures

- **WHEN** a page counts as steady, but moved too fast in every frame so far
- **THEN** nothing is captured, and the hint is `hold-still`
- **AND** after 1 s at most it is captured all the same

#### Scenario: No picture was looked at yet

- **WHEN** a page counts as steady before anybody knows whether it moves in the pictures, as on a slow phone
- **THEN** nothing is captured by itself until that is known, or until 1 s has passed
- **AND** a tap on the shutter takes the picture at once

#### Scenario: Slow detection

- **WHEN** a detection takes 0.3 s
- **THEN** a page at rest is captured within 0.9 s

#### Scenario: Page still there after a capture

- **WHEN** a page was captured automatically and stays in view
- **THEN** no second capture starts until the page has changed or left the picture

### Requirement: Tell when the picture is taken

The SDK SHALL report the status `capturing` while a capture needs frames and `processing` from the moment the picture is taken until its page is ready. During `processing` it SHALL NOT detect pages, collect frames or report an outline.

#### Scenario: Phone lowered after the picture

- **WHEN** the picture is taken and the phone moves away before the page is ready
- **THEN** the status is `processing` and no outline is reported
- **AND** the page is finished from the picture that was taken

#### Scenario: Same page after processing

- **WHEN** the page is ready and the captured page is still in view
- **THEN** no second capture starts

#### Scenario: Page swapped during processing

- **WHEN** another page lies in view once the page is ready
- **THEN** it is captured like any new page

#### Scenario: Page cannot be made

- **WHEN** making the page fails
- **THEN** the status goes back to `running` with the error code

### Requirement: Import a photo

The SDK SHALL accept an existing image and run detection, straightening and enhancement on it, without camera permission.

#### Scenario: No page found in the photo

- **WHEN** the imported photo shows no page
- **THEN** the page contains the whole photo and is marked as not detected

### Requirement: Keep several pages

A session SHALL hold several pages that can be reordered, replaced and removed, and release their memory when removed.

#### Scenario: Retake the second page

- **WHEN** the app replaces page 2 of 3
- **THEN** the order stays and the old page's memory is released

#### Scenario: Retake a rotated page

- **WHEN** the app replaces a page that was rotated
- **THEN** the new page has the rotation 0
