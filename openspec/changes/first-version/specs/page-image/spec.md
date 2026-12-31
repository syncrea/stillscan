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

### Requirement: Rotate a page

The SDK SHALL rotate a page by 0, 90, 180 or 270 degrees clockwise, counted from the straightened page and not from the last rotation. It SHALL NOT need a new photo, and no number of rotations SHALL lose quality. A new page SHALL have the rotation 0.

#### Scenario: Page that lies on its side

- **WHEN** the app sets the rotation of a page to 90
- **THEN** an export holds the same pixels, rotated clockwise by a quarter and not mirrored, without an orientation flag in the file
- **AND** the page's size and proportions are those of the rotated image

#### Scenario: All the way round

- **WHEN** a page is rotated to 90, 180, 270 and back to 0
- **THEN** an export holds exactly the pixels from before

#### Scenario: Corners of a rotated page

- **WHEN** the app corrects the corners of a rotated page
- **THEN** the corners refer to the kept source picture, which is never rotated
- **AND** the new page image keeps the rotation

#### Scenario: Another look, another place

- **WHEN** a rotated page gets another look or is moved in the list
- **THEN** it keeps its rotation

#### Scenario: Several calls at once

- **WHEN** the app sets the rotation of a page again before the last call has answered, or while the page is being made again
- **THEN** the calls take effect one after the other, and the page ends with the rotation of the last one

#### Scenario: Impossible rotation

- **WHEN** a value other than 0, 90, 180 and 270 is passed
- **THEN** the call fails with a code and the page stays as it was

### Requirement: Enhance the image

The SDK SHALL offer the presets original, colour, grey and black-white with adjustable parameters, and SHALL NOT add content the camera did not see.

#### Scenario: Change the look afterwards

- **WHEN** the app asks for another preset on a captured page
- **THEN** a new image is produced from the straightened page, not from the previous preset

#### Scenario: White paper in coloured light

- **WHEN** a page with white or pale coloured paper is enhanced with the preset colour, in light with a strong cast
- **THEN** its paper is white, and coloured print keeps its colour

### Requirement: Never hand over a lost picture

The SDK SHALL compare a finished page with the brightness it had in the picture. A page that comes out black although it was not SHALL be made once more, and otherwise be reported as `graphics-lost`.

#### Scenario: Picture lost on the way

- **WHEN** the page was bright in the picture and is black after straightening
- **THEN** no page is added
- **AND** the capture fails with `graphics-lost` and the brightness of each picture in its detail

#### Scenario: Really dark page

- **WHEN** the page was as good as black in the picture already
- **THEN** it is handed over as it is

### Requirement: Export an image

The SDK SHALL export a page as JPEG, PNG or WebP with a chosen quality and maximum size.

#### Scenario: Limit the size

- **WHEN** the app exports with a maximum long side
- **THEN** the image is scaled down to it and never scaled up

#### Scenario: Limit the size of a rotated page

- **WHEN** the page is rotated by 90 or 270 degrees
- **THEN** the limit holds for the long side of the rotated image
