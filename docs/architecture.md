# Architecture

How stillscan is built, for people who change it. How to use it is on the documentation site (`apps/docs`), the reasons behind the decisions are in [the design](../openspec/changes/first-version/design.md).

## In one paragraph

The page shows the camera and hands over frames. Two workers do everything that takes time: one finds the page, the other merges good frames into one picture where that pays, straightens it and enhances it. A pure reducer decides what happens next. Every step between a frame and a finished page is a function with a typed contract, so each one can be replaced and tested alone.

## Packages

Four packages are published. The others are internal and bundled into `@syncrea/stillscan`. An arrow means "uses". Lint enforces the directions (`depConstraints` in [`eslint.config.mjs`](../eslint.config.mjs)).

```mermaid
flowchart TD
  subgraph apps [Apps, not published]
    docs[docs]
    example[example]
  end
  subgraph published [Published]
    ui["ui<br/>@syncrea/stillscan-ui"]
    model["model<br/>@syncrea/stillscan-model"]
    docaligner["model-docaligner<br/>@syncrea/stillscan-model-docaligner"]
    sdk["stillscan<br/>@syncrea/stillscan"]
  end
  subgraph stages [Stages]
    camera
    detection
    fusion
    imaging
  end
  docs --> ui
  docs --> model
  docs --> docaligner
  example --> ui
  ui --> sdk
  model --> sdk
  docaligner --> sdk
  sdk --> stages
  sdk --> session
  stages --> graphics
  stages --> runtime
  graphics --> core
  runtime --> core
  session --> core
```

| Package            | Job                                                                                     |
| ------------------ | --------------------------------------------------------------------------------------- |
| `core`             | The contracts and pure helpers: frames, corners, homographies, stages, codes            |
| `graphics`         | WebGL2: context, textures, shader passes                                                |
| `runtime`          | The worker shell: calls, moving frames, cancelling                                      |
| `camera`           | Permission, resolution, choice of camera, live frames, exposure limit                   |
| `detection`        | Runs a model with ONNX Runtime Web and smooths the outline                              |
| `fusion`           | Sharpness, alignment and the running stack                                              |
| `imaging`          | Straightening, looks and writing files                                                  |
| `session`          | Hints, automatic capture and pages, as a pure reducer; the store for page pictures      |
| `stillscan`        | The public SDK, which joins all of these                                                |
| `model`            | Our own page detection model, the default, and its definition                           |
| `model-docaligner` | DocAligner's page detection model, the alternative                                      |
| `ui`               | Web components on the public SDK only                                                   |
| `testing`          | Fictional documents and simulated bursts; tests use it, published code never imports it |

Two rules keep this simple:

- **Stages never import each other.** What they share is a type in `core`. `fusion` does not know who found the page.
- **The UI has no private door.** It uses the `Scanner` interface like any app. That is why a simulated scanner can take its place.

`apps/lab`, the device lab, measures the internal packages directly and is not in the picture.

## Page and workers

```mermaid
flowchart LR
  subgraph page [Page]
    video["video element"]
    cam["camera<br/>permission, live frames"]
    session["session<br/>hints, auto-capture, pages"]
    outline["outline smoothing"]
    snapshot["snapshot for subscribers"]
  end
  subgraph finder ["Finder (worker)"]
    detect["detect<br/>model in WebAssembly"]
  end
  subgraph maker ["Maker (worker)"]
    collect["score, align, fuse<br/>the running stack"]
    make["rectify, enhance, export"]
  end
  cam --> video
  cam -- "newest frame" --> detect
  cam -- "frames of a held page" --> collect
  detect -- corners --> session
  detect -- corners --> outline
  collect -- progress --> snapshot
  outline --> snapshot
  session --> snapshot
  session -- "capture" --> collect
  collect -- "one picture" --> make
  make -. "corners of the finished picture" .-> detect
  make -- "page pictures" --> session
```

- **The page stays light.** It opens the camera, runs the reducer and tells subscribers. Pixels are the workers' business.
- **Two workers from one file.** The _finder_ holds the model and looks for pages. The _maker_ collects frames and makes pages. With one worker for both, a detection of about half a second stood between every two steps of a capture on the measured phone. Both run the same file, so an app hosts one file at most, and each loads only what its role needs: the model is loaded once. When the maker needs the corners of a finished picture, it asks the page, which asks the finder.
- **Each worker can break alone.** The page starts a new one for that role. A broken finder costs live detection for a moment, not the capture that is running.
- **One thread each.** WebAssembly threads would force cross-origin isolation headers on every app. Long work gives way between steps (`breathe` in `fusion`), so that new frames and the shutter get their turn.
- **Ready before the first page.** While the model loads, the maker runs its shaders and its code once on a made-up page.
- **Loading is a state of its own.** `pageFinding` in the snapshot goes from `not-loaded` through `loading` to `ready` or `failed`. The finder counts the bytes of both files against their known, uncompressed sizes, because a compressed response only gives the compressed one. A picture taken meanwhile waits up to 15 seconds for the finder. A download fails when nothing arrives for 20 seconds, and `preload()` tries again.
- **One clock.** Each worker gets the page's time when it starts. `performance.timeOrigin` cannot be used for that: a phone's sleep shifts it.
- **No work without use.** Nothing is detected during a capture. Once the frames at hand make a good picture, only four frames a second are still looked at, to keep it up to date until the shutter.
- **Slow steps skip frames.** Work on live frames runs one at a time and takes the newest frame. Frames in between are closed. No queue builds up.
- **The worker file is inlined as text** and started from a `blob:` address, so it needs no help from a bundler. For apps whose content security policy forbids that, `workerUrl` names a hosted file.
- **Addresses are resolved on the page.** Inside a `blob:` worker, relative addresses do not work.

### Calls to the worker

[`runtime`](../packages/runtime/README.md) turns worker messages into functions. A handler in the worker looks like a stage: input and an `AbortSignal` in, a `Result` out. Aborting answers `aborted` at once on the page; frames that still arrive later are closed.

## From the camera to a file

```mermaid
sequenceDiagram
  participant C as Camera
  participant P as Page (session)
  participant F as Finder
  participant W as Maker
  participant A as App

  C->>F: newest frame
  F->>P: corners, brightness
  P->>A: snapshot: hint, outline
  Note over P: page held in view
  loop until good enough
    C->>W: frame
    W->>W: crop, score sharpness and noise
    opt noisy light
      W->>W: align, merge
    end
    W->>P: progress
  end
  Note over P: steady long enough, or capture()
  P->>W: finish the capture
  W->>P: picture taken: enough frames, or time up
  P->>A: snapshot: processing
  Note over C,W: no live frames until the page is ready
  W->>W: merge what is left, read the picture
  W->>F: find the corners in it
  F->>W: corners
  W->>W: straighten, enhance
  W->>P: source, straightened page, image
  P->>A: snapshot: new page
  A->>P: exportPage()
  P->>W: write a file
  W->>A: Blob
```

1. **Camera.** `createCamera` asks for 4096 x 3072 and reads back what was granted. `requestVideoFrameCallback` announces each frame; it is the one way that Safari and Chrome share.
   Safari on iPhones hands out frames as the sensor has them, on their side, and does not say so. The camera finds out how they lie by comparing a tiny copy with what the video shows ([`turn-finder.ts`](../packages/camera/src/turn-finder.ts)), and the frame carries the turn. Whoever reads pixels goes through `drawFrame`, `copyToBitmap` or a `PlaneReader`, which turn them upright.
   With `maxExposureTime` the camera also keeps the exposure short, see [the exposure limit](#the-exposure-limit).
2. **Detect.** The frame is shrunk to the model's input. Four heatmaps come out, one per corner, and are decoded to positions finer than a pixel of the heatmap.
3. **Decide.** The session takes in each observation with its time. It picks one hint, tracks how steady the page is and returns _effects_ such as `capture`. It never reads a clock and never touches a frame, so tests can play hours of scanning in milliseconds.
4. **Collect.** See [the running stack](#the-running-stack).
   As soon as the frames at hand are enough, or the time is up, the status changes from `capturing` to `processing`. Merging the last of them, reading the picture and comparing its sharpness come after that. Nothing there needs the camera, so the phone may move. The page keeps the time limit with a clock of its own, so a busy worker cannot make people wait. The page side sends no live frames until the page is ready: they would only take time from the worker, and outlines of whatever the phone points at confuse people. The session treats this gap like a pause.
5. **Find the corners again.** The hand has moved since the last live detection, so the model looks at the finished picture too. A corner more than 8 % of the page away from the live one is put back, and each side moves onto the paper's edge right next to it ([`corners.ts`](../packages/stillscan/src/worker/corners.ts), [`refine.ts`](../packages/detection/src/refine.ts)).
6. **Rectify.** The true proportions come from the corners and the camera's focal length, then snap to A4/A5 or Letter when they are close.
7. **Enhance.** A look is a list of steps with parameters. It always starts from the straightened page.
8. **Keep.** The page store holds three pictures per page: the `source` for new corners, the `straightened` page for another look, and the finished `image`. Pages that were not used last are packed into files to save memory. In Safari, and anywhere after the GPU was lost, the last one is packed as well.
9. **Export.** The image is scaled down if asked, rotated if the page is, and encoded.

**Rotating a page** (`setRotation`) changes only its entry in the page list. The three pictures stay as they are, and the maker rotates when it writes the `image` to a file ([`export.ts`](../packages/imaging/src/export.ts)). So it costs no quality and no GPU memory, and nothing has to be repeated after new corners or another look. `size` and `proportions` of a `PageInfo` describe the rotated image; `quad` and `sourceSize` belong to the `source`, which is never rotated. This has nothing to do with the turn of a camera frame in step 1: frames are turned before anything else happens, pages are rotated at the very end ([`page-rotation.ts`](../packages/core/src/page-rotation.ts)).

Coordinates are in pixels of the picture they belong to. The origin is the outer corner of the top left pixel (see [`geometry.ts`](../packages/core/src/geometry.ts)). A cropped frame knows where it was cut out through its `origin`.

## Who owns a frame

A 3072 x 4080 frame takes 50 MB, and a phone's camera stops delivering when too many of its buffers are held. The garbage collector is too late for that, so frames are closed by hand. The rule is in [`frame.ts`](../packages/core/src/frame.ts): **a frame has one owner, and whoever receives it closes it.**

```mermaid
stateDiagram-v2
  state "Owned by the camera" as cam
  state "Owned by a step" as step
  state "Lent to a stage" as lent
  cam --> step: onFrame hands it over
  step --> lent: call a stage
  lent --> step: the promise settles
  step --> step: move to the worker
  step --> closed: close()
  closed --> [*]
```

- **Live frames** wrap the camera's buffer (`VideoFrame`). They are never held across a burst: copy, then close.
- **A frame sent to the worker** counts as closed on the page. `keepFrames: true` sends a copy instead.
- **Stages borrow their input.** They must not close it or keep it. A worker handler that wants to keep a frame takes it over with `moveFrame`.
- **Stages return new frames,** which belong to the caller. On failure, a stage closes what it made.
- **Using a closed frame throws.** That is a bug, not an expected failure.

## The running stack

[`createCollector`](../packages/fusion/src/collector.ts) turns the frames of one page into one picture. It starts when a page is seen, not at the shutter, so a capture only waits for what is still missing. When the page changes or leaves, everything is thrown away.

```mermaid
flowchart TD
  frame[Frame] --> crop[Crop to the page,<br/>score sharpness and noise]
  crop --> clean{Is one frame<br/>clean enough?}
  clean -- "yes, after 3 frames" --> single[The sharpest frame at once]
  clean -- no --> sharp{Sharp enough?}
  sharp -- no --> close1[Close]
  sharp -- yes --> queue[Short queue]
  queue --> better{Clearly sharper<br/>than the reference?}
  better -- yes --> restart[Start again from it,<br/>earlier frames go in again]
  better -- no --> align{Aligns with<br/>the reference?}
  align -- no --> close2[Close. Two in a row:<br/>start again from the second]
  align -- yes --> merge[Merge on the GPU]
  restart --> read
  merge --> read[Read noise and sharpness]
  read --> done{Good enough,<br/>no gain, or time up?}
  done -- no --> frame
  done -- yes --> check{At least 3 frames, and about<br/>as sharp as the best one?}
  check -- yes --> stacked[The stack]
  check -- no --> sharpest[The sharpest frame,<br/>with the reason]
```

- **Score.** Sharpness and noise are measured on the CPU, only on the page, and directly on the brightness plane that the camera delivers ([`planes.ts`](../packages/core/src/planes.ts)). A canvas took seven times as long on the measured phone and is only the way out for browsers without such planes. A frame is copied only when it is kept. A frame below 85 % of the best one is dropped. Noise is measured on blank paper, relative to its brightness, on the same scale as the noise of a stack.
- **See whether the page moves.** The rows and columns that were read for the sharpness also show where the page is bright and dark. Shifting them against those of the frame before gives the way in between ([`movement.ts`](../packages/fusion/src/movement.ts)), mostly to 0.1 mm. That way, times the exposure over the time between the frames, is how far the print smears: `FrameScore.blur`. The exposure is taken to be 30 ms, unless the scanner has set it. Above 0.3 mm on A4 the collector is not ready, the session holds the automatic capture for up to `movementLimit`, and a tap waits up to `timeLimit`. As long as no frame was compared with another, the session does not know and waits in the same way, so that a slow phone does not fire before it has looked. Once the page was seen at rest, only the sharpness counts: a frame that is sharper than one at rest was not smeared.
- **Stay up to date.** When one frame is enough, only the best one is kept, so there is always room to look at the next. A newer frame replaces it when it is sharper, or at least 95 % as sharp. When the page has come to rest at another place, 71 % is enough, because the old picture may be smaller or more tilted.
- **Decide.** One number, `noiseTarget`, answers two questions. A single frame with no more noise than that is the picture: no GPU work and no waiting. A noisier one is merged with others until the stack is that clean, which takes (noise of one / target)² frames. [The benchmark](benchmark.md) says where that number comes from.
- **Align.** Corner features, Lucas-Kanade tracking and a homography found with RANSAC, all in TypeScript. It starts from the page's corners in both frames, and tries other places when too few points agree there. A frame that does not fit says why, with numbers, in the timeline of the `capture` diagnostic.
- **Merge.** A sum on the GPU, in half floats. Its memory does not grow with the number of frames. Where a frame disagrees with the others, such as at a finger or a moving shadow, its part does not count. If that only turns out later, the covered part is taken from frames that are still at hand.
- **Merge sparingly where it is slow.** On a slow phone, or once a capture got no stack because a merge took more than 0.75 s, frames are merged only from a noise of 0.055 on. Then four are enough, and people hold still for up to 3 s ([`phone-pace.ts`](../packages/stillscan/src/phone-pace.ts)). Below that noise the capture says `not-worth-it`.
- **Stop.** Frames at hand count as soon as they fit into 1.5 s of merging after the shutter, by the time that merges took on this device. The target is a noise level, never "sharp enough", because more frames remove noise and not blur. People hold still for `timeLimit` at most, and in noisy light for `noisyTimeLimit`, with the hint `hold-longer`. When a stack cannot be ready in that time, the capture ends at once with the best frame.
- **Fall back.** With too few frames, or when the stack loses too much of the best frame's edge sharpness, the best frame is the result. `CaptureOrigin` says which one it was and why. A stack may lose 15 %, or 45 % when single frames are noisy, because it then wins far more than it loses.
- **Memory.** `memoryLimit` covers the running picture and all frames at hand. On top come the camera's planes, one copy per worker (19 MB each at 3072 x 4080 at most), and up to 10 MB of small copies. A tight limit means fewer frames at hand, never smaller ones.

The defaults are in [`capture.ts`](../packages/core/src/capture.ts), each with its unit.

## The exposure limit

A moving hand blurs a long exposure, and merging frames removes noise but no blur. With `camera.maxExposureTime` the scanner therefore sets exposure time and ISO by hand. [`exposure-control.ts`](../packages/camera/src/exposure-control.ts) decides, [`exposure-rules.ts`](../packages/camera/src/exposure-rules.ts) does the arithmetic, and the device lab measures with the same rules.

```mermaid
stateDiagram-v2
  auto: Automatic
  changing: Changing
  manual: Manual
  off: Automatic for good
  [*] --> auto
  auto --> changing: a page is in view<br/>and its brightness is steady
  changing --> changing: still too dark or bright
  changing --> manual: bright enough,<br/>not too bright
  manual --> changing: the page is too bright,<br/>or got darker
  changing --> off: refused, or no effect
  manual --> auto: torch, turned phone,<br/>hidden page, stop,<br/>nothing to see for 3 s
  changing --> auto: a picture cannot wait
```

- **The picture is the only light meter.** Browsers tell wrong numbers in automatic mode. The finder already has a small copy of each frame, so the brightness of the page and of the whole picture costs nothing. Only the page counts. Without one the exposure stays as it is, because a phone that is lowered between two pages sees dark things, not less light. If the picture stays black or white for 3 s, automatic mode takes over until the next page.
- **Too bright is worse than too dark.** Burnt out print is lost, a dark page can be brightened. So a page above 0.78 is always brought down to 0.7, which is about what automatic mode gives paper. A page that comes into view between 0.45 and 0.78 keeps its brightness, since it may be coloured. A darker one is brought up to 0.6 only. The page in view may lose half a stop before anything changes.
- **Time first, then ISO.** The time stays at the limit up to ISO 2000, also when that leaves the page a little darker (about 0.6). Then it grows to 10, 20 and 30 ms. In daylight at ISO 50 it gets shorter.
- **Few corrections, each of them bounded.** What is wrong has to be seen twice. The ISO is not trusted to be linear, so the result is measured and corrected again.
- **A change takes up to 500 ms to show.** Until then no frame is collected, nothing is captured by itself, and the session is told neither the brightness nor the looks of the page, which would seem to be another one. Frames from before the change are dropped with their noise values.
- **Nothing changes during a capture.** If somebody taps before the first good exposure was found or while the page is burnt out, automatic mode comes back and the picture is taken with that. The same happens when a steady page has waited 0.6 s for the first good exposure, or 1 s for a later correction.
- **A lucky first guess proves nothing:** a camera that ignores the settings looks the same. So once the first page is taken, the scanner makes the picture darker for a moment and checks that it follows. `isConfirmed` in the diagnostics says whether that happened.

## Failures

- **Expected failures are values.** Everything that can fail returns a `Result` with an [`ErrorCode`](../packages/core/src/result.ts). An exception means a bug.
- **No sentences.** `detail` is for a developer's log. Words for people exist only in `ui`.
- **Losing the GPU is normal.** A phone may take the graphics context away at any time, mostly for want of memory. `createGraphicsProvider` then makes a new one. Work that failed is tried again at once, after 0.3 s and after 1.5 s.
- **A slow phone holds two frames at most and packs every page too,** and looks for the page and collects frames in turns ([`phone-pace.ts`](../packages/stillscan/src/phone-pace.ts)). Only the camera picture keeps its full size. `memory: 'high'` turns that off.
- **After a loss the scanner asks for less.** Until the web page is loaded again it merges no frames, holds two at most, asks the camera for about 5 megapixels and packs every page a second after it was made ([`graphics-losses.ts`](../packages/stillscan/src/graphics-losses.ts)). A phone that took the GPU away once does it again for the same amount.
- **Safari's engine never merges** (`mergesSafely` in [`worker-link.ts`](../packages/stillscan/src/worker-link.ts)). A loss there takes every picture at hand with it. The capture then says `unsafe-to-merge`.
- **Lost pictures do not announce themselves.** Safari goes on with black frames and reports no error. So a frame that is black or impossibly noisy is dropped, and every finished page is compared with how bright it was in the picture ([`plausible.ts`](../packages/stillscan/src/worker/plausible.ts)). A page that comes out black is made once more, and then the capture fails with `graphics-lost`.
- **A camera without pictures is opened again.** That happens when none came for 3 s, or in Safari when they turned black, and at most 3 times a minute. After that the camera counts as ended.

## Where to extend

| You want to                         | Look at                                                                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Use another model                   | `ModelDefinition` in [`model.ts`](../packages/core/src/model.ts). Data only, no code to write.                                               |
| Replace a step                      | The contract of its stage in [`stages.ts`](../packages/core/src/stages.ts)                                                                   |
| Add a look                          | `PRESET_STEPS` in [`presets.ts`](../packages/imaging/src/presets.ts); a new kind of step also needs a shader                                 |
| Add a hint                          | `HINT_CODES` in [`session.ts`](../packages/core/src/session.ts), the rule in [`hints.ts`](../packages/session/src/hints.ts), a label in `ui` |
| Add an error code                   | [`result.ts`](../packages/core/src/result.ts), a label in `ui`, a text in `apps/docs/src/lib/codes.ts`                                       |
| Change when a capture starts itself | `DEFAULT_SESSION_SETTINGS` in [`settings.ts`](../packages/session/src/settings.ts), where each number has its reason                         |
| Build another interface             | The `Scanner` interface in [`scanner.ts`](../packages/stillscan/src/scanner.ts)                                                              |
| Add a design token                  | `DESIGN_TOKENS` in [`tokens.ts`](../packages/ui/src/tokens.ts); the table on the site follows by itself                                      |

A missing label or text for a new code is a type error, so the compiler leads you through the list.

## What is proven

Numbers from a real device are in [device-lab.md](device-lab.md): one Android phone measured in depth, and the phone test on three iPhones. What was changed because of the iPhones has not been tried on one yet. Tests run in Node, Chromium and WebKit with simulated frames. The simulator has no curved paper, glare or rolling shutter, so good results there are necessary, not sufficient.
