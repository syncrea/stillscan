# Proposal: the first version of stillscan

## Why

Web apps that ask people to photograph a document get poor pictures: one frame, whatever the hand and the light did at that moment. The open-source scanners we looked at find a page and straighten it, but none documents combining several frames. In our simulation the big wins came from resolution and from rejecting blurry frames. Stacking added up to 5 points of OCR accuracy over the sharpest frame and visibly removed noise.

## What Changes

- A headless SDK, `@syncrea/stillscan`: camera, page detection, burst, straightening, enhancement, hints, auto-capture, corner correction, page rotation, photo import and multi-page sessions.
- A web component package, `@syncrea/stillscan-ui`: a complete scanner themed through design tokens. It is also the example app.
- A model package, `@syncrea/stillscan-model`: our own page detector, trained on material without licence questions. It is the default.
- A second one, `@syncrea/stillscan-model-docaligner`: DocAligner LCNet100, the alternative.
- A documentation site and a small brand of its own.

## Capabilities

### New Capabilities

- `camera`: permission, camera choice, resolution and errors.
- `page-detection`: finding the page with a replaceable model.
- `burst-capture`: choosing, aligning and stacking frames, with a fallback.
- `page-image`: straightening, corner correction, rotation, enhancement and export.
- `scan-session`: hints, auto-capture, photo import and multiple pages.
- `scanner-ui`: the themeable web components.
- `detector-training`: our own model and how it earns its place.
- `docs-site`: the documentation website.

### Modified Capabilities

None. This is the first change.

## Non-goals

- PDF export, drizzle, glare removal, flattening of curved paper.
- Any generative enhancement.
- Uploads, accounts or OCR. The app does what it wants with the images.
- Browsers older than iOS 18 and Chrome 94. Desktop browsers are best effort.

## Impact

- New runtime dependencies: `onnxruntime-web` in the SDK and `lit` in the UI package.
- Apps host the model file and the ONNX runtime's WASM file themselves (about 6 MB compressed (17 MB uncompressed) together, loaded once).
- Creating the GitHub repository, publishing to npm and setting up the domain each wait for the owner's explicit go-ahead.
