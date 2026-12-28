# scan-session

## ADDED Requirements

### Requirement: Say what is wrong

While the camera runs, the SDK SHALL report at most one hint at a time as a typed code.

#### Scenario: Several problems at once

- **WHEN** the scene is dark and no page is in view
- **THEN** only the hint with the higher priority is reported

### Requirement: Capture automatically

The SDK SHALL capture by itself once the page has been steady for a set time, if auto-capture is on.

#### Scenario: Steady page

- **WHEN** the corners stay within the tolerance for the set time
- **THEN** a capture starts

#### Scenario: Page still there after a capture

- **WHEN** a page was captured automatically and stays in view
- **THEN** no second capture starts until the page has changed or left the picture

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
