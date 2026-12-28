# burst-capture

## ADDED Requirements

### Requirement: Stack frames until the picture is good enough

A capture SHALL drop blurry frames, align the others and merge them one by one, and SHALL stop when the picture reaches the set quality or the time is up.

#### Scenario: Good light

- **WHEN** the noise target is reached after a few frames
- **THEN** the capture ends without taking more frames
- **AND** the result names the strategy `stacked`, the number of frames used and that the target was reached

#### Scenario: Dim light

- **WHEN** the noise target is not reached within the time limit
- **THEN** the capture ends with what it has
- **AND** the result says that the time was up

### Requirement: Use the frames from before the shutter

The SDK SHALL collect good frames while a page is held in view, so that a capture only waits for what is still missing.

#### Scenario: Page held for a while

- **WHEN** enough good frames were stacked before the capture starts
- **THEN** the capture ends without waiting for new frames

#### Scenario: Another page

- **WHEN** the page in view changes or leaves before a capture
- **THEN** no frame of the earlier page is part of the result

### Requirement: Report progress

While frames are being stacked, the SDK SHALL report how far the picture is from the set quality.

#### Scenario: Picture improves

- **WHEN** a frame was added to the stack
- **THEN** the progress is updated and never exceeds its end

### Requirement: Never return less than the sharpest frame

The SDK SHALL return the sharpest frame when stacking fails or when its result loses more sharpness against that frame than the lower noise is worth. By default a stack may lose 15 %, and 45 % when the frames are noisy, as in dim light.

#### Scenario: Dim light

- **WHEN** a stack of noisy frames is a little less sharp than the sharpest frame
- **THEN** the result is the stack

#### Scenario: Blurred stack

- **WHEN** a stack loses more sharpness than allowed
- **THEN** the result is the sharpest frame with the reason `less-sharp`

#### Scenario: Page moved during the burst

- **WHEN** fewer than 3 frames can be aligned
- **THEN** the result is the sharpest frame
- **AND** it names the strategy `sharpest` and the reason

#### Scenario: App prefers one frame

- **WHEN** the app sets the strategy to `sharpest`
- **THEN** no alignment or stacking takes place

### Requirement: Limit memory

Stacking SHALL stay within a memory limit, 305 MB by default, whatever the number of frames.

#### Scenario: Large frames

- **WHEN** the waiting frames would exceed the limit
- **THEN** the least sharp ones are dropped, and no frame is scaled down
