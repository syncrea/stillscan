# page-image

## ADDED Requirements

### Requirement: Straighten the page

The SDK SHALL turn the area inside the four corners into an upright rectangle with the page's true proportions.

#### Scenario: Tilted A4 page

- **WHEN** an A4 page is photographed at an angle
- **THEN** the result has the proportions of A4

### Requirement: Correct the corners

The SDK SHALL straighten a page again with corners the app provides, without a new photo.

#### Scenario: Corner moved by hand

- **WHEN** the app passes four new corners for a captured page
- **THEN** the page image is rebuilt from the kept source

#### Scenario: Impossible corners

- **WHEN** the four corners cross or lie on one line
- **THEN** the call fails with `invalid-corners` and the page stays as it was

### Requirement: Enhance the image

The SDK SHALL offer the presets original, colour, grey and black-white with adjustable parameters, and SHALL NOT add content the camera did not see.

#### Scenario: Change the look afterwards

- **WHEN** the app asks for another preset on a captured page
- **THEN** a new image is produced from the straightened page, not from the previous preset

### Requirement: Export an image

The SDK SHALL export a page as JPEG, PNG or WebP with a chosen quality and maximum size.

#### Scenario: Limit the size

- **WHEN** the app exports with a maximum long side
- **THEN** the image is scaled down to it and never scaled up
