# Handoff: 0.1.x, state and next steps

Written on 2026-12-28, updated on 2026-12-29, for the agent that goes on with this work on another machine. Read `AGENTS.md` first, then this file. Delete this file with the last merge of the work it describes.

## In short

- **0.1.0 is released** on npm, and the website is live at https://stillscan.syncrea.ch.
- The first iPhones showed that 0.1.0 is **not usable there**: pictures came in sideways, and merging killed the graphics context, which gave black pages.
- **The sideways pictures are fixed in `main`** and online on the website, but **not on npm** and **not yet confirmed on an iPhone**.
- **This branch, `continue-0.1.1`,** holds two pieces of work: black pages on iPhones, and blurred pages with a moving hand. Both are finished as far as a computer can tell. **What is missing are phones and the owner's decisions.**
- **Nothing on this branch has been tried on a phone.** All numbers after the fixes come from simulations.

## Where everything is

| What                                   | Where                                                      | State                                                |
| -------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| Sideways pictures (`dd35476`)          | `main` (`462280e`)                                         | merged, online, waits for an iPhone                  |
| Black pages, lost graphics (`55b8cfb`) | this branch                                                | done, waits for an iPhone                            |
| Blurred pages (`229c83f`)              | this branch                                                | done, waits for a phone                              |
| Phone test                             | https://stillscan.syncrea.ch/phone-test/, hidden, no-index | works, the new report and warning are on this branch |
| Design, specs, open tasks              | `openspec/changes/first-version/`                          | tasks 11.x are current                               |
| Model in 8 or 4 bits                   | `docs/research/model-precision.md`                         | evaluated, waits for the next training               |
| Phone results so far, benchmark        | `docs/device-lab.md`, `docs/benchmark.md`                  | up to date, the fixes are not measured on a phone    |

The branches `first-version`, `phone-test` and `iphone-fix` are fully merged into `main` and only history.

### Set up

Node 22.12 or later, pnpm through corepack. The website has its own version of Playwright, so its browsers are installed from `apps/docs`. On Linux WebKit also needs `playwright install-deps webkit` with sudo.

```sh
git fetch && git switch continue-0.1.1
corepack pnpm install --frozen-lockfile
corepack pnpm exec playwright install chromium-headless-shell webkit
(cd apps/docs && corepack pnpm exec playwright install chromium-headless-shell webkit)
corepack pnpm check
```

## Checks on this branch

On 2026-12-29 everything passed on the combined state: lint, typecheck, unit tests and build of all 17 projects, the browser tests in Chromium and in WebKit, `format:check`, and the website tests (212 passed, 26 skipped on purpose). `lost-pictures.browser.test.ts` also passed on a single core.

`main` (`462280e`) is green: CI, and the website tests on GitHub.

## What the iPhones showed

Version 0.1.0, three iPhones, each through the phone test.

| Phone     | System, browser    | Outline and shutter                | Black pages                    | Merging step                                   |
| --------- | ------------------ | ---------------------------------- | ------------------------------ | ---------------------------------------------- |
| iPhone 17 | iOS 27.2, Chrome   | outline off, never fired by itself | none                           | 2 of 15 frames fitted, no loss                 |
| iPhone 13 | Safari 27.2        | outline off, never fired by itself | 1 of 4: the merging step       | graphics context lost                          |
| iPhone 11 | Brave, engine 27.2 | outline off, never fired by itself | 3 of 4: all but the first step | graphics context lost, in the dim step as well |

The camera grants 3024 x 4032 on all of them. One look for the page takes 35 ms (17), 95 ms (13) and 80 ms (11).

**Sideways pictures, fixed in `main`.** Two faults in WebKit, both reproduced by Playwright's WebKit on Linux and covered by tests:

1. `new VideoFrame(video)` drops the rotation, and nothing says so. `packages/camera/src/turn-finder.ts` compares a tiny drawing of the video with one of the frame, and the frame carries the turn (`FrameContent.turn`). Whoever draws or copies from a frame has to use `drawFrame`, `copyToBitmap` or a `PlaneReader` of `core`.
2. Cutting a part out of a `VideoFrame` squeezes the whole picture into the part's size. Parts are now cut on a canvas there.

## Part A: black pages and lost graphics on iPhones

### What is known

Proven by a test (`packages/stillscan/src/lost-pictures.browser.test.ts`, Chromium with simulated faults):

- After a forced loss of the context at 0 to 60 draws, the scanner still makes a good page and stops merging.
- A bitmap that is empty when it is uploaded gives a black page although the light was measured as good. The check of the finished page turns that into an error.

Seen in the reports:

- iPhone 13: brightness 0.45 and noise 0.0055 were measured, and the page was still completely black. Checking the light alone is not enough.
- iPhone 11: after a gap of about 1.4 s, every frame had exactly brightness 0 and noise 0.

Assumed, not proven:

- iOS ends WebKit's GPU process for want of memory. Estimates: a stack 195 MB, each 12 megapixel bitmap 48 MB, each half-float target 97 MB.
- The failed merges on the iPhone 17 come from the two faults above: alignment and merging saw different parts. The page also moved by about 578 pixels, which would be enough as well.
- The first iPhone 11 frames with an impossible noise of 0.5 and 1.6 came before the loss. The reason is unknown.

### What is written

- Impossible frames are dropped, and finished pages are checked for black (`packages/stillscan/src/worker/plausible.ts`, `makePage` in `worker/operations.ts`), with one more try and then the error `graphics-lost`.
- After a loss: new tries after 0, 300 and 1500 ms, then no merging and at most 8 megapixels until the web page is reloaded (`graphics-losses.ts`, `worker-link.ts`).
- **No merging in Safari's engine at all** (`mergesSafely()` in `worker-link.ts`, reason `unsafe-to-merge`).
- A video without a picture is skipped instead of reported as an error. After 3 s without a picture, or when pictures turn black (Safari only), the camera is opened again, at most 3 times a minute.
- Canvases and GPU memory are freed earlier.

### Done on 2026-12-29

- The two failing tests of `camera` were faults of the tests: one faked `setTimeout` but not `clearTimeout`, the other compared a time with exactly 0. `expectPicture` is right.
- New diagnostics: `frames-turned`, `parts` of an `align` step, `brightness` of a capture. A page that comes out black names the brightness of each picture.
- The phone test reports all that, the frames, the screen, the WebGL limits, lost contexts and restarts. It reads the camera in the first step already.
- The phone test warns about private pages at the start and at the checkbox for pictures. A fictional page to print is still an idea.
- Architecture, guides, D6c in the design, scenarios, and "First iPhones" in `docs/device-lab.md`.

### Next step

Task 11.21: repeat the phone test on the three iPhones.

## Part B: blurred pages with a moving hand

### What is known

A Pixel 10 Pro XL delivered a page that could not be read (seventh visit in `docs/device-lab.md`). The collector stopped after three frames, because the memory limit left room for two and clean frames are never merged, so nothing made room. Nothing looked at blur, and a slow movement counted as rest.

**The measure:** how far the page moved between two frames, times the exposure (30 ms unless the scanner set it). The limit is 0.3 mm on A4. In simulations words stayed readable up to 0.25 mm and got lost from 0.35 mm on.

Ruled out: edge strength along against across the movement (a sharp form with long rules looks blurred), the width of edges, fine against coarse steps, and an absolute sharpness (depends on how much print there is).

Limits of the measure: it underestimates a fast tremor, 30 ms is too strict in good light, and it cannot see a wrong focus.

### What is written

- Only the best frame is kept, and the scanner looks until the shutter (`packages/fusion/src/{collector,movement,score}.ts`, `packages/stillscan/src/live.ts`).
- A page that moves waits up to 1 s for the shutter and 0.5 s after it, then the sharpest frame is taken (`packages/session/src/{tracking,scanner-state,settings}.ts`).
- Pages that never came to rest are marked, and the review says so.
- Additions to the API, all optional: `CaptureOrigin.isLikelyBlurred`, `FrameScore.blur`, `ScoreInput.exposureTime`, `CaptureStep.blur`, `session.autoCapture.movementLimit`, the label `review.blurred`.

**The benchmark does not show a gain** (`docs/benchmark.md`, "A moving hand"): 96.2 % against 95.5 % at 1080p, 98.8 to 99.2 % against 99.5 % at 3072 x 4080. An earlier run with 87.8 % before did not repeat. Nothing else got worse. Whether the change helps has to be seen on the phone that showed the fault.

In the real SDK in Chromium a steady hand waits about 0.4 s from rest to the picture, before and now.

Time until the picture is taken, from a **model of the timing, not from the SDK**: a steady hand 0.55 s as before, a trembling one 0.57 s, a very shaky one 0.88 s (before 0.59 s), a steady drift of 15 mm/s 2.8 s (before 0.75 s).

Turned iPhone frames give the same movement, sharpness and brightness as upright ones, by their planes and by a canvas (`packages/fusion/src/planes.browser.test.ts`).

### Next step

Task 11.18: try it on a phone, a moving hand at 3072 x 4080 and how long a steady hand waits.

## After both parts

1. Ask the owner before merging into `main`. That puts the website online by itself.
2. Let the phones repeat the phone test: iPhone 17, 13 and 11, and the Pixel. Only then release (see below).

## Decisions for the owner

- **No merging on iPhones,** not even on the iPhone 17, which merged without a loss. Recommended until iPhones have confirmed the fixes: their single frames had little noise, and a loss destroys every picture at hand.
- **0.1.1 or 0.2.0.** All additions are optional.
- **2.8 s for a hand that drifts steadily:** acceptable, or rather a blurred page sooner?
- **An exposure limit of 10 ms as the default** (`camera.maxExposureTime`, off today). It would very likely have prevented the blurred page. Recommended only once more phones follow it reliably.

## Known and left for later

- **Our model misses bright pages that nearly fill the picture.** One such picture, an open spiral sketchbook, was found in 0 of 4 turns; the DocAligner model found it in all 4. It is not caused by the turn.
- The owner decided to keep our own model as it is and to retrain it later with own photos (`training/docs/photo-guide.md`). Do not ask for photos until then.
- Merging in really dim light has not been seen on a phone (task 11.14).
- The benchmark page keeps memory over many rows. The scanner itself does not leak.

## Rules that are not in `AGENTS.md`

- **The repository is public.** Reports of the phone test hold pictures of private documents. They stay on the owner's machine and out of the repository, tests, commits and logs. `apps/lab/results/` is ignored by git and is the place for them; `pnpm phone-tests` compares them. Ask the owner for them if you need them.
- **No notes about phone tests in public texts** (website, package READMEs), neither "tested on" nor "not tested on". They belong into `openspec/` and `docs/`.
- **Releases need the owner.** After each green CI run on `main` a release run waits for approval on GitHub. Do not approve or dispatch one yourself. The playbook is the `release` skill in `.claude/skills/`.
- **No AI attribution** in commits, pull requests, issues or comments.
- `docs/typescript.md` is only changed when the owner asks.
