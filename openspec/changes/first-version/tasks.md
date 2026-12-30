# Tasks

Work packages for parallel building. Packages 2 to 6 start once package 1 is merged. Package 7 and the brand and shell of package 10 touch nothing the others need, so they start together with package 1.

## 1. Groundwork (first, alone)

- [x] 1.1 Define the contracts in `core`: frames and ownership, quads, homographies, stages, `ModelDefinition`, result and hint codes
- [x] 1.2 Write and test the geometry helpers in `core`, including the true aspect ratio from four corners
- [x] 1.3 Build the WebGL2 pass helper in `graphics` and the browser test setup (Chromium and WebKit)
- [x] 1.4 Build the worker shell: inlined, `workerUrl`, newest-frame-wins, cancellation
- [x] 1.5 Write the fictional documents and the burst simulator that tests and the benchmark share
- [x] 1.6 Build the device lab page and serve it over HTTPS on the local network
- [x] 1.7 Run the device lab on the Android phone and record the numbers in `docs/`; adjust D4 to D6 if they disagree
- [x] 1.8 Create the private GitHub repository and get CI green there

## 2. Camera

- [x] 2.1 Permission, constraints, granted size, minimum and error codes
- [x] 2.2 List and switch cameras; handle a camera that ends by itself
- [x] 2.3 Live frame source with clear ownership

## 3. Detection and model package

- [x] 3.1 Run a model definition with ONNX Runtime Web in the worker
- [x] 3.2 Decode corner heatmaps with sub-pixel precision and a confidence
- [x] 3.3 Package DocAligner LCNet100 with its licence and a note on its data
- [x] 3.4 Smooth the corners over time for the overlay

## 4. Burst

- [x] 4.1 Burst buffer with crop and memory limit
- [x] 4.2 Sharpness scoring and rejection
- [x] 4.3 Feature tracking and RANSAC homography in TypeScript
- [x] 4.4 Robust merge in WebGL2
- [x] 4.5 Fallback to the sharpest frame, with the reason
- [x] 4.6 Turn the burst into a progressive stack: live picking, one frame at a time, stop at a noise target, new reference when a sharper frame arrives
- [x] 4.7 Compare the progressive stack with the fixed burst on the same simulated frames

## 5. Page image

- [x] 5.1 Straightening in WebGL2 with the true proportions
- [x] 5.2 Enhancement steps and presets
- [x] 5.3 Export with format, quality and maximum size
- [x] 5.4 Rotate a page in quarters (D7b): `setRotation` in the SDK and in the simulated scanner, applied when a file is written

## 6. Session

- [x] 6.1 Hint rules with priorities and minimum duration
- [x] 6.2 Steadiness and auto-capture
- [x] 6.3 Pages: order, replace, remove, release

## 7. Our own model (the first version ships with it as it is)

- [x] 7.1 Python project with `uv`, data manifest with sources and licences
- [x] 7.2 Renderer for fictional documents on CC0 surfaces
- [x] 7.3 Pilot training and a report: does training from scratch work?
- [x] 7.4 Photo guide for the owner: what to photograph, how many, how to label
- [x] 7.5 Full training and comparison with DocAligner on SmartDoc and simulated scenes
- [x] 7.6 Package our own model and make it the default, with DocAligner as the alternative (D14)
- [ ] 7.8 Scan with our own model on an iPhone and on a slower Android phone; so far it ran on one high-end Android phone

## 8. Public SDK (after 2 to 6)

- [x] 8.1 `createScanner`, photo import, corner correction, replaceable stages
- [x] 8.2 Sample apps with Vite, webpack and Angular that build and load model and WASM
- [x] 8.3 Benchmark: detection, alignment error, words read; sharpest against stacked

## 9. UI package (after 8.1; can start on a fake scanner)

- [x] 9.1 Tokens and the `labels` object with English defaults
- [x] 9.2 Viewfinder, corner editor, review, pages, and the complete scanner
- [x] 9.3 Keyboard, screen reader and reduced motion
- [x] 9.4 A button in the review that rotates the page (after 5.4)

## 10. Docs site (brand and shell with 1; content after 8 and 9)

- [x] 10.1 Brand assets: mark, favicon, sharing image
- [x] 10.2 Tokens, layout, landing page in light and dark
- [x] 10.3 Guide, components page with theme editor, API reference, try-it page
- [x] 10.4 `docs/architecture.md`

## 11. Finish

- [x] 11.1 Full checks and a browser test of the whole flow with a fake camera
- [ ] 11.2 Try the scanner on the Android phone with printed fictional documents
- [ ] 11.3 Run the device lab and the same scan test on a borrowed iPhone
- [x] 11.4 Prepare release 0.1.0; publish only after the owner's go-ahead (released on 2026-12-28)
- [x] 11.5 Tell taking the picture from making the page: status `processing`, frozen picture, no live work in between
- [x] 11.6 Two workers, and the measured noise decides between one frame and a stack; `/speed.html` in the device lab
- [x] 11.8 Tell whether pages can be found yet, load the model early, try again after a failure
- [x] 11.9 Limit the exposure time against motion blur, with a switch in the lab
- [x] 11.10 Scan with the exposure limit on the Android phone, 10 ms and off, under a lamp (sixth visit in `docs/device-lab.md`): pages no longer burn out, the gain is small, so the limit stays off
- [x] 11.12 Keep pages from burning out with the exposure limit, and leave the exposure alone between pages
- [ ] 11.11 Settle on real phones before the release. The public texts carry no notes about this (owner, 2026-12-28), so they must be true by then:
  - iPhone and iPad with iOS 18 (11.3), above all camera start, picture size, WebGL2 in the worker, memory
  - a phone with little memory and a slower one; Samsung Internet; a web view inside a native app; Firefox on Android
  - merging noisy frames in really dim light (11.14)
  - a screen reader on a phone, VoiceOver and TalkBack
  - the limits behind the hints with people who do not know the scanner
  - a content security policy outside Chromium
- [ ] 11.7 Run `/speed.html` and `/scanner.html` on the Android phone, in good and in dim light; check the noise target and the limits against the numbers
- [x] 11.13 Force a merge on the Android phone (sixth visit): 6 of 6 frames fitted
- [x] 11.15 Phone test at `/test/` for friends with other phones: three scans, the merging test, one result file; `pnpm phone-tests` compares the files
- [ ] 11.16 Send the address of the phone test to people with other phones, iPhones first, and write what comes back into `docs/device-lab.md`
- [x] 11.17 Keep looking at frames until the shutter, wait for the page to rest, mark pages that never did (seventh visit)
- [x] 11.22 Wait for the first look at a picture before the shutter goes off by itself: "not measured yet" counted as "does not move" in 0.1.1
- [ ] 11.18 Try 11.17 on a phone: a moving hand at 3072 x 4080, and how long a steady hand waits
- [x] 11.19 Survive lost graphics contexts and black frames, turn the frames of iPhones upright (D6c)
- [x] 11.20 Phone test: a clear warning about private pages, and a report with the turn, the frames, the parts that were merged and the brightness on the way
- [ ] 11.21 Repeat the phone test on the iPhone 17, 13 and 11: upright pages, no black ones, no lost graphics
- [x] 11.23 Collect photos at `/train/`, hidden like the phone test: scan, correct the corners, confirm; one HTML file with small photos and corners, unpacked by `stillscan-training import-photos`
- [x] 11.25 Save memory after a lost graphics context, and with `memory: 'low'`; a long test of 20 pages in the phone test
- [x] 11.27 Count the time of pictures ourselves when the browser tells the same one again and again
- [x] 11.29 Notice slow phones, let them do one thing at a time and save memory
- [ ] 11.30 Repeat the phone test on the Galaxy S22 and the Pixel 10 Pro XL: page ready in under 3 s on the first (0.1.7: 20 pages without a crash, but 3.4 to 4.8 s), no change on the second
- [x] 11.31 Find out why finished pages of the Galaxy S22 have wrong edges, from a report with pictures
- [x] 11.32 Let a dark page with little noise be captured by itself, merge on slow phones only in the dark, and keep the frames when the outline jumps
- [ ] 11.33 Try 11.32 on the Galaxy S22 and on an iPhone, also in the dark
- [ ] 11.28 Confirm on an iPhone that hints show and the shutter goes off by itself (0.1.7 on an iPhone 17 Pro: hints yes, the shutter in one step of four)
- [ ] 11.26 Let iPhones do the long test, and decide from it whether Safari should save memory from the start
- [ ] 11.24 Collect about 200 photos on several phones and score the detector on them
- [ ] 11.14 Scan in really dim light on a phone and check that frames are merged

## Later, after the first version

- Improve our own model with photos taken for this project (about 200 for testing first, see `training/docs/photo-guide.md`). The training cannot mix in photos yet. Weak today: narrow coloured bars along an edge, pages on a pile of white sheets.
