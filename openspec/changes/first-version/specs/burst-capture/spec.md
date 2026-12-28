# burst-capture

## ADDED Requirements

### Requirement: Stack a burst

A capture SHALL collect a burst, drop blurry frames, align the rest and merge them into one image of the page.

#### Scenario: Steady burst

- **WHEN** at least 3 sharp frames of a flat page can be aligned
- **THEN** the result is a stacked image
- **AND** it names the strategy `stacked` and the number of frames used

### Requirement: Never return less than the sharpest frame

The SDK SHALL return the sharpest frame when stacking fails or its result is less sharp than that frame.

#### Scenario: Page moved during the burst

- **WHEN** fewer than 3 frames can be aligned
- **THEN** the result is the sharpest frame
- **AND** it names the strategy `sharpest` and the reason

#### Scenario: App prefers one frame

- **WHEN** the app sets the strategy to `sharpest`
- **THEN** no alignment or stacking takes place

### Requirement: Limit memory

A burst SHALL stay within a memory limit, 225 MB by default, by keeping fewer frames.

#### Scenario: Large frames

- **WHEN** the frames to keep would exceed the limit
- **THEN** only the sharpest frames that fit are kept, at full resolution
