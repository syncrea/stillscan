# burst-capture

## ADDED Requirements

### Requirement: Merge only as many frames as the noise needs

A capture SHALL measure the noise of single frames relative to the brightness of the paper. When one frame meets the noise target, it SHALL return the sharpest frame at hand without merging. Otherwise it SHALL drop blurry frames, align the others and merge them one by one until the noise target is met or the time is up.

#### Scenario: Good light

- **WHEN** a single frame has no more noise than the target
- **THEN** the result is the sharpest of the frames at hand
- **AND** it names the strategy `sharpest` and the reason `low-noise`

#### Scenario: Noisy light

- **WHEN** a single frame has more noise than the target, and the frames at hand suffice to meet it
- **THEN** the capture takes no more frames
- **AND** the result names the strategy `stacked`, the number of frames used and that the target was reached

#### Scenario: Dim light

- **WHEN** the noise target is not reached within the time limit
- **THEN** the capture ends with what it has
- **AND** the result says that the time was up

### Requirement: Never make people wait for the device

By default, a person SHALL hold still for no longer than 0.5 s after the shutter, or 1.5 s when single frames are noisy. The picture SHALL count as taken once its frames are at hand, before they are merged, read or compared. The limit SHALL hold while a worker is busy. Only when no frame at all has arrived may it take longer, up to 2 s.

#### Scenario: Busy worker

- **WHEN** the time is up while the device still works on a frame
- **THEN** the status changes to `processing` at once

#### Scenario: Slow device

- **WHEN** the measured time per merge says that no stack can be ready in time
- **THEN** the capture ends at once with the best frame
- **AND** the result says that a stack was out of reach

#### Scenario: Longer than usual

- **WHEN** a capture goes on because single frames are noisy
- **THEN** the hint `hold-longer` is reported

### Requirement: Take the page at rest

The SDK SHALL go on looking at frames until the shutter, whatever the memory limit, and SHALL prefer newer frames among those that are about as sharp. It SHALL estimate how far the page moved while a frame was exposed. As long as that is more than print can bear, a capture SHALL wait for a better frame within its time limit.

#### Scenario: Phone comes to rest

- **WHEN** the first frames of a page are blurred and later ones are sharp
- **THEN** the result is one of the later frames

#### Scenario: Page that fills a large picture

- **WHEN** the memory limit leaves room for only two frames
- **THEN** every new frame can still replace the best one

#### Scenario: Steady hand

- **WHEN** the page is at rest from the first frame on
- **THEN** the capture takes no longer than without the estimate

#### Scenario: Page never rests

- **WHEN** the time is up and the page moved in every frame
- **THEN** the result is the sharpest frame
- **AND** it is marked as likely blurred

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

### Requirement: Merge only where it is safe

The SDK SHALL NOT merge frames in Safari's engine, nor in any browser after the graphics context was lost, until the web page is loaded again.

#### Scenario: Noisy light on an iPhone

- **WHEN** single frames are noisy and the browser is Safari
- **THEN** the result is the sharpest frame with the reason `unsafe-to-merge`

#### Scenario: The outline jumps

- **WHEN** the outline of a page at rest jumps, for example from the paper's edge to a coloured bar along it
- **THEN** the frames that were collected stay
- **AND** they are thrown away when another page lies in the same place

#### Scenario: Graphics lost while merging

- **WHEN** the phone takes the graphics context away during a capture
- **THEN** the capture still ends with a page from a single frame
- **AND** the app receives the diagnostic `graphics-lost`

#### Scenario: A phone that copes

- **WHEN** the graphics context was never lost, the phone is not slow and `memory` is `auto`
- **THEN** the scanner asks for the full picture and merges as usual

#### Scenario: Memory is short

- **WHEN** the context was lost before, or `memory` is `low`
- **THEN** the scanner merges no frames, and packs every page soon after it was made
- **AND** it asks the camera for about 5 megapixels

### Requirement: Relieve slow phones

The SDK SHALL notice a phone that takes long to look for the page, and SHALL then look and collect frames in turns instead of at the same time, unless `memory` is `high`.

#### Scenario: A slow phone

- **WHEN** the middle of five looks for the page takes more than 350 ms
- **THEN** no frame is collected while the page is looked for, except after the shutter
- **AND** the app receives the diagnostic `slow-phone`

#### Scenario: Merging takes long

- **WHEN** the phone is slow, or a capture got no stack because a merge took more than 0.75 s
- **THEN** frames are merged only from a noise of 0.055 on, four at most, and people hold still for up to 3 s
- **AND** below that the result is the sharpest frame, with the reason `not-worth-it` when it has more noise than asked for

#### Scenario: A fast phone that is busy

- **WHEN** single looks take longer than that
- **THEN** nothing changes

### Requirement: Limit memory

Stacking SHALL stay within a memory limit, 305 MB by default, whatever the number of frames.

#### Scenario: Large frames

- **WHEN** the waiting frames would exceed the limit
- **THEN** the least sharp ones are dropped, and no frame is scaled down
