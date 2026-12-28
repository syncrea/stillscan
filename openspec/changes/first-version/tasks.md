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

- [ ] 4.1 Burst buffer with crop and memory limit
- [ ] 4.2 Sharpness scoring and rejection
- [ ] 4.3 Feature tracking and RANSAC homography in TypeScript
- [ ] 4.4 Robust merge in WebGL2
- [ ] 4.5 Fallback to the sharpest frame, with the reason
- [ ] 4.6 Turn the burst into a progressive stack: live picking, one frame at a time, stop at a noise target, new reference when a sharper frame arrives
- [ ] 4.7 Compare the progressive stack with the fixed burst on the same simulated frames

## 5. Page image

- [x] 5.1 Straightening in WebGL2 with the true proportions
- [x] 5.2 Enhancement steps and presets
- [x] 5.3 Export with format, quality and maximum size

## 6. Session

- [x] 6.1 Hint rules with priorities and minimum duration
- [x] 6.2 Steadiness and auto-capture
- [x] 6.3 Pages: order, replace, remove, release

## 7. Our own model (runs alongside, does not block the release)

- [ ] 7.1 Python project with `uv`, data manifest with sources and licences
- [ ] 7.2 Renderer for fictional documents on CC0 surfaces
- [ ] 7.3 Pilot training and a report: does training from scratch work?
- [ ] 7.4 Photo guide for the owner: what to photograph, how many, how to label
- [ ] 7.5 Full training and comparison with DocAligner on the photo test set

## 8. Public SDK (after 2 to 6)

- [ ] 8.1 `createScanner`, photo import, corner correction, replaceable stages
- [ ] 8.2 Sample apps with Vite, webpack and Angular that build and load model and WASM
- [ ] 8.3 Benchmark: detection, alignment error, words read; sharpest against stacked

## 9. UI package (after 8.1; can start on a fake scanner)

- [ ] 9.1 Tokens and the `labels` object with English defaults
- [ ] 9.2 Viewfinder, corner editor, review, pages, and the complete scanner
- [ ] 9.3 Keyboard, screen reader and reduced motion

## 10. Docs site (brand and shell with 1; content after 8 and 9)

- [x] 10.1 Brand assets: mark, favicon, sharing image
- [x] 10.2 Tokens, layout, landing page in light and dark
- [ ] 10.3 Guide, components page with theme editor, API reference, try-it page
- [ ] 10.4 `docs/architecture.md`

## 11. Finish

- [ ] 11.1 Full checks and a browser test of the whole flow with a fake camera
- [ ] 11.2 Try the scanner on the Android phone with printed fictional documents
- [ ] 11.3 Run the device lab and the same scan test on a borrowed iPhone
- [ ] 11.4 Prepare release 0.1.0; publish only after the owner's go-ahead
