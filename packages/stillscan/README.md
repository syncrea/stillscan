# @syncrea/stillscan

Headless document scanner SDK for the browser: camera, page detection, burst stacking, straightening and enhancement. It has no UI and no texts; [`@syncrea/stillscan-ui`](../ui/README.md) adds both.

**Status:** an early version. Names may still change before 1.0.

## Use

```ts
import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

const scanner = createScanner({ model: pageDetector() });

const unsubscribe = scanner.subscribe(({ hint, outline, pages }) => {
  // Draw from the snapshot. It is plain data and the same object until something changes.
});

const started = await scanner.start(document.querySelector('video'));
if (!started.success) {
  console.log(started.error.code); // for example 'permission-denied'
}
// A page that is held still is captured by itself. Or on a button:
const captured = await scanner.capture();
if (captured.success) {
  const file = await scanner.exportPage(captured.value.id, { format: 'jpeg' });
}
scanner.dispose();
```

Expected failures are results with a `code`, never exceptions. Every member is described in the types.

- **`capture()`** takes the page in view. Without one it takes the whole picture and marks the page with `isDetected: false`. If an automatic capture is running already, it returns that one.
- **`status`** in the snapshot tells the two parts of a capture apart. During `capturing` frames are still needed, so ask people to hold still. During `processing` the picture is taken and its page is being made: the phone may move, and nothing is detected until the page is ready. `stop()` calls off a capture in both.
- **`importImage(file)`** makes a page of a photo, without the camera. It turns the photo the way its EXIF data says. Photos above 16.8 megapixels are scaled down, above 120 megapixels refused.
- **Corners** are looked for again in the finished picture and moved onto the paper's edges. A corner that is more than 8 % of the page away from where the live picture showed it is put back. An imported photo, and a capture without a page in view, have no live picture to compare with: there a wrong corner stays, so let people check these pages.
- **`setCorners`** and **`setEnhancement`** work on kept pictures, so nothing has to be photographed again. The kept picture is the page with 5 % of room around it: corners can be moved out that far and no further.
- **`setRotation(id, 90)`** rotates a page clockwise by 0, 90, 180 or 270 degrees, counted from the straightened page. `exportPage` writes the rotated pixels, and it costs no quality. `size` and `proportions` fit the rotated page. `quad`, `sourceSize` and `exportSource` belong to the kept picture, which is never rotated.
- **`pause()`** and **`resume()`** are for the time a person reviews a page.

## Options

| Option                   | Default                             | What it does                                                                                                                                                 |
| ------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `model`                  | required                            | The page detection model                                                                                                                                     |
| `wasmUrl`                | next to the SDK's file              | Where the ONNX Runtime's WASM file is                                                                                                                        |
| `workerUrl`              | the worker inside the SDK           | For a content security policy that forbids `blob:` workers                                                                                                   |
| `camera.idealSize`       | 4096 x 3072                         | What the camera is asked for                                                                                                                                 |
| `camera.minShortSide`    | 1080                                | Below it, starting fails with `resolution-too-low`                                                                                                           |
| `camera.maxExposureTime` | off                                 | Longest exposure of a frame in ms, against motion blur. No effect where a page cannot set exposure time and ISO, as in Safari                                |
| `capture`                | noise 0.012, 0.5 s or 1.5 s, 305 MB | Strategy, noise target, time limits, least frames, memory                                                                                                    |
| `memory`                 | `'auto'`                            | `'auto'` saves memory only on slow phones and after the phone took the graphics away; `'low'` does it from the start, `'high'` never because a phone is slow |
| `session`                | see `SessionSettingsOverrides`      | When hints show and when a capture starts by itself                                                                                                          |
| `enhancement`            | `{ preset: 'colour' }`              | The look of new pages                                                                                                                                        |
| `isAutoCaptureEnabled`   | `true`                              | Whether a steady page is captured by itself                                                                                                                  |
| `stages`                 | the built-in ones                   | Replaces `detect`, `score`, `align`, `fuse`, `rectify`, `enhance`                                                                                            |
| `onDiagnostic`           | none                                | Timings and problems, for logs                                                                                                                               |

`@syncrea/stillscan-model` is the model to start with. [`@syncrea/stillscan-model-docaligner`](../model-docaligner/README.md) is the alternative, and says when to choose it.

## Files your app serves

The SDK requests three files at most and nothing else: the model, the WASM file, and the worker if you pass `workerUrl`. The worker file is started twice, once to find pages and once to make them. The model is loaded once.

| File                                                     | Size    | With gzip |
| -------------------------------------------------------- | ------- | --------- |
| The SDK with its worker, before your bundler minifies it | 264 KB  | 87 KB     |
| `@syncrea/stillscan/ort-wasm-simd-threaded.wasm`         | 14.8 MB | 3.8 MB    |
| `@syncrea/stillscan-model/page-detector-256-fp16.onnx`   | 2.4 MB  | 2.2 MB    |
| `@syncrea/stillscan/worker`, only for `workerUrl`        | 163 KB  | 57 KB     |

Serve the WASM file compressed: it saves 11 MB per first visit. It has to come from the same version of the SDK, because it belongs to the exact version of the ONNX Runtime inside.

The first visit has to wait for these files. `scanner.preload()` loads them before the camera starts, and `pageFinding` in the snapshot says `not-loaded`, `loading` (with the downloaded share), `ready` or `failed`, so your app can tell why no outline shows up yet.

Vite and webpack copy the WASM file and the model on their own. With another bundler, copy them and pass the addresses:

```ts
createScanner({
  model: pageDetector({ url: '/scanner/page-detector-256-fp16.onnx' }),
  wasmUrl: '/scanner/ort-wasm-simd-threaded.wasm',
});
```

## When something fails

- **The model does not load:** the camera runs all the same, `pageFinding.status` is `failed`, `lastError` is `model-load-failed`, and `capture()` takes whole pictures. `preload()` or the next `start()` tries again. A download counts as failed when nothing arrives for 20 seconds.
- **The GPU is lost:** the step runs again on a new context.
- **The worker breaks:** a running capture fails with `worker-failed`, a new worker starts, and the pages stay. After three times in a row it is left at that until the next `start()`.

## Replacing a stage

```ts
createScanner({
  model: pageDetector(),
  stages: {
    enhance: async ({ frame }, { signal }) => myLook(frame, signal),
  },
});
```

A stage gets borrowed frames and returns new ones; the rules are on the `Stage` type. The built-in stages run in the worker, but a function cannot be sent there, so yours runs on the page. That has a price:

- It blocks the page while it computes. Start a worker of your own for heavy work.
- It gets copies of the frames, up to 50 MB each at the largest camera size. The reference frame and the frames of a stack are sent once and are the same objects each time.
- `detect` is cheap to replace, because a camera frame is copied without its pixels. With an own `detect`, the model and the WASM file are not loaded.

An exception in your stage becomes a problem in `onDiagnostic` and a code. It does not stop the scanner.

## Tested on

[`docs/benchmark.md`](../../docs/benchmark.md) has the numbers on simulated pages. Simulated cameras in desktop Chromium. WebKit on Linux has no camera and no WebGL in workers, so there only photos that cannot be read and the codes are tested.

## Licence

MIT. The package contains the [ONNX Runtime](https://github.com/microsoft/onnxruntime), also MIT; `THIRD-PARTY-NOTICES.txt` has its licence and those of its parts.
