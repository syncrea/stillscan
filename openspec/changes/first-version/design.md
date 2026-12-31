# Design: the first version of stillscan

## Context

The workspace is scaffolded: empty packages, the dependency direction enforced by lint, checks passing. The measurements below come from an earlier simulation and desktop benchmark. The device lab has since run on one high-end Android phone (`docs/device-lab.md`), and D4 to D6 are adjusted to its numbers. No iPhone has been measured.

- LCNet100 found the page in 300 of 300 SmartDoc frames and 99% of synthetic scenes. SmartDoc is part of its training data, so the first number flatters it.
- One detection takes 54 ms on a desktop with one WASM thread and 150 ms on the phone.
- 15 uncompressed 4K frames need about 498 MB. At 1080p it is about 124 MB.

## Goals / Non-Goals

**Goals:** a scan that is never worse than the sharpest frame; every step replaceable; nothing leaves the device; usable from plain HTML and any framework.

**Non-Goals:** see the proposal.

## Decisions

### D1 One SDK, built from small internal packages

The internal `@stillscan/*` packages are bundled into `@syncrea/stillscan`, as in exprit. The model and the UI are packages of their own, because their size, licence and audience differ. All three share one version number. They are ESM only: the SDK needs a browser.

### D2 Every step is a function with a typed contract

`createScanner({ model, stages: { detect, score, align, fuse, rectify, enhance } })` takes a model and optional replacements. A stage is an async function from typed input to typed output. It gets an `AbortSignal` and never owns the frames it is given unless its contract says so. Expected failures come back as `{ success: false, error: { code } }`. Exceptions are for programming mistakes.

### D3 The app passes the model

`ModelDefinition` describes a model: URL, input size and channel order, how to decode the output, licence. `pageDetector()` returns one, and `pageDetector({ url })` points at a copy the app hosts. The SDK contains no weights and names no host.

Added on 2026-12-28: on the phone the camera was there up to 11 seconds before the model, and nothing said so. Now the snapshot tells how far loading is, and the scanner element loads the model as soon as it can be seen. That downloads about 6 MB before anybody taps Start, so an app can switch it off, and data saving in the browser does. A picture taken too early is not refused: it is taken at once and waits for the model, because the person has the page in front of them now.

### D4 Heavy work runs in two workers

Changed on 2026-12-28 after the first scans on the phone. One worker did everything, and every step of a capture waited behind a detection of half a second.

The same worker file is started twice. One finds pages and holds the model, the other one scores, aligns, merges and makes pages, with WebGL2 on an `OffscreenCanvas`. The model is loaded once. The second worker costs a JavaScript heap and a thread, but no second model or GPU context. Each worker keeps one copy of the camera's planes, 19 MB at most. The page only shows the video and hands over frames through `requestVideoFrameCallback`, the one path that iOS Safari and Chrome share. Detection takes the newest frame when it is free and skips the rest, about 6 times a second on the measured phone. The outline is smoothed in between. Sharpness, noise and the small picture for the model are read from the camera's own planes with `VideoFrame.copyTo`, which took 37 ms on the measured phone against 252 ms through a canvas. Browsers without such planes use the canvas. The worker file is inlined, so it works with any bundler. `workerUrl` serves apps whose content security policy forbids `blob:` workers. WASM threads are not used, because they would force cross-origin isolation headers on every app.

### D5 The camera asks for its largest picture and accepts 1080p

The camera is asked for an ideal of 4096 x 3072 and the granted size is read back. The measured phone grants 3072 x 4080 at about 29 frames per second, which gives an A4 page about 1.3 times more pixels per side than 4K. (The plan first asked for 3840 x 2160.) A short side under 1080 fails with `resolution-too-low`, unless the app lowers `minShortSide`. Cameras are never picked by their label, because labels are translated.

### D6 Stack progressively until the picture is good enough, fall back to the sharpest frame

Changed on 2026-12-28 at the owner's request. The first version of this decision collected a fixed burst of 15 frames and merged it once.

Only picking good frames has to keep up with the camera. Everything after that is a running stack that takes one frame at a time.

1. **Pick, live.** Crop each frame to the page plus a margin, score its sharpness, drop blurry frames at once. Good ones wait in a short queue. When it is full, the least sharp one goes.
2. **Add, as fast as the device can.** Align the frame to the reference (corner features, Lucas-Kanade, RANSAC homography), merge it into the running result on the GPU, close it. Frames that do not align are dropped. A finger or a moving shadow must not leave a trace, although later frames are not known yet.
3. **Judge.** After each frame the stack knows how much noise is left and how sharp it is compared with its best frame.
4. **Stop** when the noise target is reached and enough frames are in, when more frames no longer help, or when the time is up.
5. **Fall back.** If the stack is less sharp than the best frame beyond a tolerance, or fewer than 3 frames aligned, return the best frame.

- **Collecting starts early.** Frames count from the moment a page is held in view, not from the shutter. An automatic or manual capture then only waits for what is still missing. If the page changes or leaves, the stack is thrown away.
- **The reference can change.** A few of the best frames stay in reserve. When a clearly sharper frame arrives, the stack starts again from it and takes the reserve in first.
- **The measured noise decides** (changed on 2026-12-28 at the owner's request, who had to hold still for too long). The first frames tell how noisy one frame is. Clean enough, and the sharpest of the few at hand is the picture, at once. Noisy, and only as many are merged as the noise target needs. Only then may a capture take longer than half a second after the shutter, up to 1.5 s, and it says so with the hint `hold-longer`.
- **A reference may be from before the phone came to rest** (2026-12-28, after the first noisy capture on a phone failed). Alignment starts from the page's corners in both frames. Two frames in a row that do not fit give up a reference with fewer than 3 frames, those two are kept, and no pair is tried twice.
- **A merge never makes people wait.** The picture counts as taken when the frames for it are at hand. Merging the rest takes up to 1.5 s more, in which nobody holds still. When the time per merge on this device says that a stack cannot be ready, the best frame is taken at once.
- **The picture is up to date, and waits for the page to rest** (2026-12-28, after a phone took a blurred page, see the seventh visit in `docs/device-lab.md`). The cause was memory: a page that fills 3072 x 4080 leaves room for two frames. When one clean frame is enough, nobody merges the two, so from the third look on every frame was dropped until the shutter. Now only the best one stays, and looking goes on, four times a second once the picture is good. Blur also lowered the noise and nothing looked at it. Now the movement between two frames does, see below.
- **Movement is measured, blur is not.** No measure of a single picture held for every page. On the picture from the phone the edges along the movement were clearly weaker than those across it (0.13 against 0.68 to 0.86 for the sharp ones). But a simulated form with long rules has 0.07 when it is perfectly sharp, and at 1080p a letter gets from 0.6 to 0.8 before it falls. The width of edges stops growing at the width of a stroke. So the way the page went between two frames counts, times the exposure. 0.3 mm on A4 is the limit: small print stayed readable up to 0.25 mm and lost words from 0.35 mm on, at both picture sizes. The exposure is unknown in automatic mode, so 30 ms are assumed. In good light that is too much, and somebody who moves waits for nothing. A steady hand does not.
- **It ends after 1.5 s.** A steady page that moves in the pictures waits up to 1 s for the shutter (`movementLimit`) and up to 0.5 s after it. Then the sharpest frame is the picture, marked with `isLikelyBlurred` if the page never rested. An app or the review screen can suggest a retake.
- **More frames remove noise, not blur.** Four times the frames halve the noise. The target is therefore a noise level, never "sharp enough".
- **Memory** is the running result, the queue and the reserve, within the limit of 305 MB, whatever the number of frames. That is what a page filling a 3072 x 4080 picture needs; the first limit of 225 MB was too small for it. Phones with less memory and iPhones still have to confirm it.

The result says which strategy produced it, how many frames went in, why it stopped, and why it fell back if it did. `strategy: 'sharpest'` turns stacking off.

### D6b A short exposure, with the ISO making up for it

Added on 2026-12-28 at the owner's request. More frames remove noise but no blur (D6), so the time of a single exposure is worth limiting. The measurements are in `docs/device-lab.md`.

- **The app sets a longest time,** `camera.maxExposureTime`. Off by default for now; the open checks are in `tasks.md`. It is off on the lab's scanner page as well, until a phone has confirmed the change after the fifth visit.
- **The target is absolute: what automatic mode gives paper.** The camera starts as always and stays automatic until a page is in view. From then on only the brightness of the page in the live picture counts, because the browser's own numbers are wrong in automatic mode. A page above 0.78 is brought down to 0.7 at once. One that comes into view between 0.45 and 0.78 keeps its brightness, because it may be coloured, and a darker one is brought up to 0.6 at most. While it stays in view, a page may lose half a stop.
- **Nothing is learnt from a wrong exposure.** The first version took over the brightness of each new page as its target, up to 0.85, and allowed half a stop above it. On the phone 12 of 18 pages came out at 0.82 or more, 6 of them burnt out (fifth visit in `docs/device-lab.md`).
- **Without a page the exposure stays.** A phone that is lowered between two pages sees dark things, not less light. Only when the picture stays black or white for 3 s does automatic mode take over, until the next page.
- **Too bright is worse than too dark.** Burnt out print is lost for good. So the limits are not symmetrical, and a tap on a burnt out page takes the picture in automatic mode.
- **The first guess** comes from the exposure time the browser tells when the camera opens, with an assumed ISO. The measured picture corrects it.
- **Dim light may exceed the limit,** in steps of 10 ms up to 30 ms, once ISO 2000 is not enough for about 0.6. A page that is a little darker is better than a blurred one.
- **People do not wait for it.** A capture is held while the brightness jumps, but not for more than 0.6 s while the first good exposure is being found, and 1 s for a later correction. Then it is taken in automatic mode.
- **Without the settings nothing happens.** iPhones have none today, and that is not an error. A camera that refuses them or ignores them stays automatic for the rest of the session and says so in the diagnostics.

- **It is the cure for blur, not only a help** (simulated on 2026-12-28). At 2 cm per second, 30 ms smear 0.6 mm and 10 ms 0.2 mm. The first loses up to nine words in ten at 1080p, the second hardly any. The scanner also knows the time then, and lets people move three times as fast. That speaks for 10 ms as the default once more phones have shown that they follow.

Rejected: `exposureCompensation`, which makes the picture darker but leaves the time to the phone. And remembering the exposure between visits, because the light is another one.

### D6c Expect to lose the graphics, and never hand over a black page

Added on 2026-12-28, after three iPhones ran the phone test ([First iPhones](../../../docs/device-lab.md#first-iphones-2026-12-28)). Two of them lost the graphics context while merging, and pages came out black without an error.

- **No merging in Safari's engine.** A loss destroys every picture at hand, and single frames of those phones had little noise. The capture says `unsafe-to-merge`. To be looked at again once iPhones have confirmed the rest.
- **After a loss, less memory** until the web page is loaded again: no merging anywhere, two frames at hand, a camera picture of about 5 megapixels (200 dpi on A4), and every page packed. At first it was only a limit of 8 megapixels per page. An iPhone 13 Pro showed on 2026-12-29 that this did nothing: its pages had 6.6 to 7.6.
- **In Safari the latest page is packed too,** a second after it was made. As pixels it took about 100 MB while the next page was made, and on that iPhone the two scans that began like this came out black at first, while the two that began without a page worked. Few scans, so the long test has to confirm it.
- **Other phones pay nothing.** Nobody can ask an iPhone for its memory, so a loss is the sign. Everything that costs quality waits for it. `memory: 'low'` does it from the start.
- **Three more tries,** at once, after 0.3 s and after 1.5 s. An iPhone 11 showed nothing for about 1.4 s, and a context made before that is lost at once.
- **The finished page is checked, not only the frame.** On an iPhone 13 a frame measured bright and the page was black all the same. A page that comes out black is made once more, then the capture fails with `graphics-lost`.
- **The camera is opened again** after 3 s without a picture, and in Safari when its pictures turn black, at most 3 times a minute. Elsewhere black is just dark.
- **The turn of a frame is found by comparing it with the video,** because Safari does not tell it. When it cannot be told, as on a blank wall, the frame is copied from the video element: slower, but upright.

That iOS runs out of memory is an assumption. The estimates are 195 MB for a stack and 48 MB for every 12 megapixel bitmap.

### D6d The time of a picture always moves on

Added on 2026-12-29, after no iPhone had ever taken a picture by itself ([iPhone 17 and iPhone 13 Pro](../../../docs/device-lab.md#iphone-17-and-iphone-13-pro-2026-12-29-evening)). The time of a frame is the browser's as long as that moves on, because it says when the picture was taken. When it stands still or goes back, `performance.now()` counts instead. Phones whose browser tells the time notice nothing.

### D6e Slow phones do one thing at a time

Added on 2026-12-29, after a Galaxy S22 felt laggy ([Galaxy S22](../../../docs/device-lab.md#galaxy-s22-2026-12-29)).

- **A phone is slow when the middle of five looks for the page takes more than 350 ms.** The Galaxy takes about 420, a Pixel 10 Pro XL 120, an iPhone 13 Pro 100. The first run of the model was considered as a sign, too. It comes once, so one hiccup could make a fast phone work with less, and the camera is open by then anyway. It stays slow until the web page is loaded again.
- **Looking and collecting take turns.** Side by side they only slow each other down. While nobody holds still, 120 ms of pause follow each look. The shutter never waits for a look.
- **Two frames at hand, and every page packed,** as after a lost graphics context (D6c). **The camera keeps its full size.** 0.1.5 asked for about 5 megapixels the next time, and on the Galaxy those pictures were blurred and took four times as long to read (device lab, 2026-12-30).
- **Merging only where it changes a lot,** since 2026-12-30. The Galaxy still tried in every step: it had become just fast enough not to count as slow, needed about a second per frame and never got the three it takes. Words read on 12 simulated pages, sharpest frame against mostly three or four merged: 96.4 to 96.5 % at a noise of 0.027, 92.2 to 92.6 % at 0.043, 58 to 89 % at 0.073. Two merged frames gave 57 to 65 % at 0.073, so a smaller stack is no way out. Merging therefore starts at 0.055 there, stops at four frames and may take 3 s. A capture that got no stack because a merge took more than 0.75 s counts as a sign as well. The numbers come from simulated noise; the merge in the dark has not been tried on a phone.
- **The outline glides for a third of the time between two looks,** at most 200 ms. With the usual 60 ms it went and stopped.
- **`memory: 'high'` turns this off,** for apps that want the full quality, and for the tests and the benchmark, whose results must not depend on the computer.

A computer limited to 0.4 of a core, where a look takes as long as on the Galaxy, one run each: a look took 179 instead of 430 ms, the page was looked for 2.6 instead of 2.4 times a second, and 58 instead of 46 pictures a second were drawn.

### D7 The page keeps its true proportions

The aspect ratio is computed from the four corners and the camera geometry, not from their bounding box. A ratio close to A4, A5 or Letter snaps to it. Otherwise the computed ratio stays. The uncropped source is kept with each page until it is released, so corners can be corrected later without a new photo.

### D7b The rotation is a property of the page, and applied when a file is written

Added on 2026-12-29. A page can come out sideways or upside down, for example when the paper lies crosswise or a photo was imported. An app needs a button for that.

- **Absolute, clockwise, in quarters.** `setRotation(id, 90)` twice is 90, not 180. So a repeated or late call does no harm, and 0 is always the way back.
- **The kept pictures stay as they are.** Only `exportPage` rotates, after scaling down. So nothing is lost however often somebody taps, a tap answers at once, and it takes no graphics memory, which is what iPhones lack (D6c). The price is a slower export of a rotated page. Rotating the kept image instead would have to be repeated after every new look and new corners.
- **Corners never rotate.** `quad`, `sourceSize`, `setCorners` and `exportSource` refer to the kept source picture. A corner editor works on that picture and need not know the rotation.
- **`size` and `proportions` describe the exported image.** `aspectRatio` has always been width over height of the page image. If it stayed behind, an app that lays out a PDF page with it would squeeze the picture. The paper format is the same in both directions.
- **A wrong number is a failure,** `export-failed`, as for a look that cannot be made. TypeScript refuses it anyway, so a new code would only cost every app a text for something people never see.
- **It is not the turn of camera frames.** That one, `FrameContent.turn`, makes the frames of iPhones upright before anything else happens (D6c). In the code frames are turned and pages are rotated.

Out of scope: finding the right direction automatically, and free angles.

### D8 Enhancement only redistributes what is there

The presets `original`, `colour`, `grey` and `black-white` are lists of steps with parameters: even out the light, white balance, contrast, sharpen, adaptive threshold. Sharpening is stronger when more frames were stacked, because there is less noise to amplify. The default is `colour`.

The white balance goes by the blank paper of the page and takes it for white. Pale coloured paper and white paper in coloured light look the same, and documents are nearly always white. Up to 0.1.8 a strong cast counted as coloured paper and stayed, which left white pages of an iPhone 13 light blue. Only a page printed in a deep colour keeps it now, because making it white would bring out the noise.

### D9 Hints are codes with a priority

One hint at a time: `no-page`, `too-dark`, `too-far`, `too-tilted`, `page-cut-off`, `hold-longer`, `hold-still`, `ready`. A hint has to last a moment before it replaces another, so the text does not flicker. A dark page with little noise is not `too-dark` (since 2026-12-30): an iPhone 17 Pro showed pages at a brightness of 0.26, right at the limit, with a noise of 0.006 to 0.009, and the hint kept the shutter from going off. Auto-capture fires after the corners have been steady for 0.3 s and two detections, and there is a picture in which the page does not move (D6). It can be turned off, and manual capture always works. Without a detected page, manual capture returns the whole picture, marked as such.

A capture has two parts, and people have to know which one it is. While frames are needed the status is `capturing`; once the picture is taken it is `processing`. On the first phone the page appeared only 3 to 4 seconds after the ring was full, and nothing said that the picture was there. Nothing is detected or collected then, because that shares the worker with the page being made. The live picture freezes and says that it is taken, so nobody holds the phone still for nothing. The gap without observations counts as a pause, not as the page being away.

### D10 The UI is Lit components on public API only

`<stillscan-scanner>` is the complete flow. The parts (`-viewfinder`, `-corner-editor`, `-review`, `-pages`) can be used alone. Theming has three layers: a few brand tokens, semantic tokens derived from them, and component tokens. `::part` covers the rest. Words come from a typed `labels` object. The package ships English defaults only; an app passes its own object, whole or in part, for any other language.

### D11 Quality is measured, not judged by eye

A benchmark renders fictional documents, simulates bursts with known motion, runs the real SDK in a browser and reports page detection (IoU above 0.9), alignment error and the share of words Tesseract reads. It compares sharpest and stacked results. A device lab page runs on a phone and reports granted resolution, burst rate, timings and memory. Both start early, because D4 to D6 rest on assumptions they can disprove.

### D12 Our own model starts from random weights

An LCNet100-style heatmap network with an extra "page present" output, trained with PyTorch on one local GPU. No ImageNet weights, and no fine-tuning, distilling or labelling with DocAligner. Data: our own rendered fictional documents on CC0 surfaces, SmartDoc (CC BY 4.0, with attribution), and photos the owner takes. Photos are split by scene and device, with a set that is only ever used for testing. A pilot run decides whether the approach works before we render at scale.

SmartDoc was only used for testing in the end, and there are no photos of the owner yet.

It was to replace DocAligner once it matches it on the photo test set. The owner switched earlier, see D14.

### D13 The brand is a still page on a blue desk

A saturated blue desk, white paper, and one orange that only ever marks the page that was found. The mark shows two frames still moving and one page at rest. Fonts and site structure follow exprit, so the projects read as siblings. The mockups are in `mockups/`. All documents shown are fictional.

### D14 Our own model is the default

Decided by the owner on 2026-12-28, after scanning ten pages with it on a phone. It is in a package of its own, `@syncrea/stillscan-model`, and everything we show uses it. DocAligner stays in its package as the alternative.

- **It is faster,** at looking for the page and so until the shutter. The numbers are in `docs/device-lab.md`.
- **We know what it was trained on:** our own renders, CC0 surfaces and light, and fonts under the OFL. So the weights are under MIT. DocAligner's training data is only partly known.
- **It worked in the hand.** All ten pages were found and taken automatically, and no corner was corrected.
- **It is weaker on SmartDoc,** the only real photographs it was measured on: 98.0 % against 99.9 %, and 82.9 % against 100 % for pages on a pile. DocAligner was trained on SmartDoc. The README of the package names this and the other limits.

This is less proof than D12 asked for: there is no comparison on the owner's photos yet. The owner decided on 2026-12-28, after scanning with both on a phone, that the first version ships with our model as it is; photos serve to improve it later. Going back to DocAligner is a change of one import.

On 2026-12-30 the model was trained again for black backgrounds, and its file became smaller (4 and 8 bit weights). The numbers above are those of the first one; the new ones are in `training/reports/balanced.md`.

## Risks / Trade-offs

- **Phones are too slow for D4 to D6** → the device lab comes with the groundwork. Fallbacks in order: detect less often, align at lower resolution, stack fewer frames.
- **iOS stays unproven** → WebKit runs in automated tests, but it has no real camera. iOS counts as untested until someone runs the device lab on an iPhone, and the docs say so.
- **Stacking does not beat the sharpest frame on real phones** → the fallback protects the result, and the default can change to `sharpest` without an API change.
- **DocAligner's training data has unclear origins** → the weights are in their own package with that stated, and are never the starting point for ours.
- **Our own model fails on photos nobody has tried yet** → DocAligner stays as the alternative, and the model is improved with photos after the first version.
- **Bundlers treat model and WASM files differently** → explicit URLs always work. A test builds sample apps with Vite, webpack and Angular.

## Migration Plan

Nothing exists yet, so there is nothing to migrate. The first release is 0.1.0, and the API may change until 1.0.

## Open Questions

None left. The owner decided on 2026-12-28:

- The UI package ships English defaults only, with a configurable `labels` object.
- The GitHub repository is created privately after the groundwork and becomes public with 0.1.0.
- An iPhone is borrowed for a device lab run and a scan test before 0.1.0.
