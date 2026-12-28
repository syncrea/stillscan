# Design: the first version of stillscan

## Context

The workspace is scaffolded: empty packages, the dependency direction enforced by lint, checks passing. The measurements below come from an earlier simulation and desktop benchmark. **Nothing has been measured on a phone yet.** One high-end Android phone is available for testing and no iPhone.

- LCNet100 found the page in 300 of 300 SmartDoc frames and 99% of synthetic scenes. SmartDoc is part of its training data, so the first number flatters it.
- One detection takes 54 ms on a desktop with one WASM thread. Phones will be slower.
- 15 uncompressed 4K frames need about 498 MB. At 1080p it is about 124 MB.

## Goals / Non-Goals

**Goals:** a scan that is never worse than the sharpest frame; every step replaceable; nothing leaves the device; usable from plain HTML and any framework.

**Non-Goals:** see the proposal.

## Decisions

### D1 One SDK, built from small internal packages

The internal `@stillscan/*` packages are bundled into `@syncrea/stillscan`, as in exprit. The model and the UI are packages of their own, because their size, licence and audience differ. All three share one version number. They are ESM only: the SDK needs a browser.

### D2 Every step is a function with a typed contract

`createScanner({ model, detect, score, align, fuse, rectify, enhance })` takes a model and optional replacements. A stage is an async function from typed input to typed output. It gets an `AbortSignal` and never owns the frames it is given unless its contract says so. Expected failures come back as `{ success: false, error: { code } }`. Exceptions are for programming mistakes.

### D3 The app passes the model

`ModelDefinition` describes a model: URL, input size and channel order, how to decode the output, licence. `docaligner()` returns one, and `docaligner({ url })` points at a copy the app hosts. The SDK contains no weights and names no host.

### D4 Heavy work runs in one worker

Detection, scoring, alignment and WebGL2 run in a worker with an `OffscreenCanvas`. The page only shows the video and hands over frames through `requestVideoFrameCallback`, the one path that iOS Safari and Chrome share. Detection takes the newest frame when it is free and skips the rest. The worker is inlined, so it works with any bundler. `workerUrl` serves apps whose content security policy forbids `blob:` workers. WASM threads are not used, because they would force cross-origin isolation headers on every app.

### D5 The camera asks for 4K and accepts 1080p

The camera is asked for an ideal of 3840 x 2160 and the granted size is read back. A short side under 1080 fails with `resolution-too-low`, unless the app lowers `minShortSide`. Cameras are never picked by their label, because labels are translated.

### D6 Stack by default, fall back to the sharpest frame

A burst collects up to 15 frames, crops each to the page plus a margin, and keeps at most 150 MB. If that is not enough, it keeps fewer frames, not smaller ones.

1. Score sharpness and drop blurry frames. The best frame becomes the reference.
2. Align up to 10 frames to it: start from the detected corners, track corner features with Lucas-Kanade, fit a homography with RANSAC. Drop frames with a high residual.
3. Merge on the GPU with a weighted mean that ignores outliers.
4. Compare the stack's edge sharpness with the reference frame's. If it is lower beyond a tolerance, or fewer than 3 frames aligned, return the reference frame.

The result says which strategy produced it and why. `strategy: 'sharpest'` turns stacking off.

### D7 The page keeps its true proportions

The aspect ratio is computed from the four corners and the camera geometry, not from their bounding box. A ratio close to A4, A5 or Letter snaps to it. Otherwise the computed ratio stays. The uncropped source is kept with each page until it is released, so corners can be corrected later without a new photo.

### D8 Enhancement only redistributes what is there

The presets `original`, `colour`, `grey` and `black-white` are lists of steps with parameters: even out the light, white balance, contrast, sharpen, adaptive threshold. Sharpening is stronger when more frames were stacked, because there is less noise to amplify. The default is `colour`.

### D9 Hints are codes with a priority

One hint at a time: `no-page`, `too-dark`, `too-far`, `too-tilted`, `page-cut-off`, `hold-still`, `ready`. A hint has to last a moment before it replaces another, so the text does not flicker. Auto-capture fires after the corners have been steady for a set time. It can be turned off, and manual capture always works. Without a detected page, manual capture returns the whole picture, marked as such.

### D10 The UI is Lit components on public API only

`<stillscan-scanner>` is the complete flow. The parts (`-viewfinder`, `-corner-editor`, `-review`, `-pages`) can be used alone. Theming has three layers: a few brand tokens, semantic tokens derived from them, and component tokens. `::part` covers the rest. Words come from a message table that apps can replace.

### D11 Quality is measured, not judged by eye

A benchmark renders fictional documents, simulates bursts with known motion, runs the real SDK in a browser and reports page detection (IoU above 0.9), alignment error and the share of words Tesseract reads. It compares sharpest and stacked results. A device lab page runs on a phone and reports granted resolution, burst rate, timings and memory. Both start early, because D4 to D6 rest on assumptions they can disprove.

### D12 Our own model starts from random weights

An LCNet100-style heatmap network with an extra "page present" output, trained with PyTorch on one local GPU. No ImageNet weights, and no fine-tuning, distilling or labelling with DocAligner. Data: our own rendered fictional documents on CC0 surfaces, SmartDoc (CC BY 4.0, with attribution), and photos the owner takes. Photos are split by scene and device, with a set that is only ever used for testing. A pilot run decides whether the approach works before we render at scale.

It replaces DocAligner when it matches it on the photo test set. Then it gets its own package, and apps change one import.

### D13 The brand is a still page on a blue desk

A saturated blue desk, white paper, and one orange that only ever marks the page that was found. The mark shows two frames still moving and one page at rest. Fonts and site structure follow exprit, so the projects read as siblings. The mockups are in `mockups/`. All documents shown are fictional.

## Risks / Trade-offs

- **Phones are too slow for D4 to D6** → the device lab comes with the groundwork. Fallbacks in order: detect less often, align at lower resolution, stack fewer frames.
- **iOS stays unproven** → WebKit runs in automated tests, but it has no real camera. iOS counts as untested until someone runs the device lab on an iPhone, and the docs say so.
- **Stacking does not beat the sharpest frame on real phones** → the fallback protects the result, and the default can change to `sharpest` without an API change.
- **DocAligner's training data has unclear origins** → the weights are in their own package with that stated, and are never the starting point for ours.
- **From-scratch training is not good enough** → DocAligner stays while we collect more photos.
- **Bundlers treat model and WASM files differently** → explicit URLs always work. A test builds sample apps with Vite, webpack and Angular.

## Migration Plan

Nothing exists yet, so there is nothing to migrate. The first release is 0.1.0, and the API may change until 1.0.

## Open Questions

- Which languages does the UI package ship with? Every word can be replaced either way. I'd ship English and German: both can be checked by people we know, and each further language has to be maintained.
  - (*) English and German
  - ( ) English only
  - ( ) English, German, French, Italian and Romansh
- When should the GitHub repository be created? I'd create it privately after the groundwork, so CI runs early while nothing unfinished is public. The site can only go live once it is public or the plan allows private Pages.
  - (*) Private first, public with 0.1.0
  - ( ) Public from the start
  - ( ) Local only until the first version is done
- How do we treat iPhones for 0.1.0? I'd borrow one for an hour, because the camera is where iOS differs most and most visibly.
  - (*) Borrow an iPhone before the release
  - ( ) Release with iOS marked as untested
  - ( ) Rent real devices from a testing service
