# Device lab results

Measured with [`apps/lab`](../apps/lab/README.md). Each number is a median. Add a section per device.

## High-end Android phone, 2026-12-28

Chrome 159, 8 cores, 8 GB, PowerVR D-Series GPU. Two runs with the main camera, in close agreement.

| What                                      | Result                                       |
| ----------------------------------------- | -------------------------------------------- |
| Granted for 3840 x 2160 ideal             | 2160 x 3840, about 33 frames per second      |
| Burst of 15 full frames                   | 0.5 s, 498 MB at four bytes per pixel        |
| Burst of 15 frames cropped to 1728 x 3072 | 0.5 to 0.6 s, 319 MB at four bytes per pixel |
| Copying one frame to a bitmap             | 9 to 12 ms, up to 22 ms                      |
| Sharpness of one 1728 x 3072 frame        | 27 to 29 ms on the CPU, 183 to 192 ms on GPU |
| Uploading and merging 10 frames           | 0.26 to 0.29 s                               |
| LCNet100 (fp32, WASM, one thread)         | 150 ms per run, first run 230 ms             |
| Loading the model and the runtime         | 0.9 to 1 s                                   |
| WebGL2 in the worker                      | works, float targets render and blend        |

What follows from it:

- The full 4K burst is fast enough, so nothing needs a lower resolution.
- Page detection runs about 6 times a second. The outline needs smoothing between detections.
- Sharpness is scored on the CPU from a sample of the page. The two times in these tables do not compare the two ways, see [below](#what-the-sharpness-numbers-measured).
- Ten frames of 1728 x 3072 need 212 MB. The first limit of 150 MB would have kept only seven.
- The camera also reports a maximum of 4080 x 3072, measured below.

### The same phone, limited to 1080p

One run. The camera has a mode of its own for this, so the browser scaled nothing.

| What                                   | 1080p                                   | 4K, from above |
| -------------------------------------- | --------------------------------------- | -------------- |
| Granted                                | 1080 x 1920, about 33 frames per second | 2160 x 3840    |
| Burst of 15 full frames                | 0.45 s, 124 MB at four bytes per pixel  | 0.5 s, 498 MB  |
| Copying one frame to a bitmap          | 1.6 ms                                  | 9 to 12 ms     |
| Sharpness of one frame cropped to 80 % | 26 ms on the CPU, 62 ms on the GPU      | 27 to 29 ms    |
| Uploading and merging 10 frames        | 0.10 s                                  | 0.26 to 0.29 s |
| LCNet100                               | 150 ms per run                          | 150 ms         |

Everything fits easily at 1080p. What such a phone lacks is detail: an A4 page that fills the width gets 1080 pixels across, about 130 dpi, against about 260 dpi at 4K.

### The same phone, largest 4:3 picture

One run, again a mode of the camera itself.

| What                                   | 4:3                                     | 4K, from above |
| -------------------------------------- | --------------------------------------- | -------------- |
| Granted                                | 3072 x 4080, about 29 frames per second | 2160 x 3840    |
| Burst of 15 full frames                | 0.75 s, 752 MB at four bytes per pixel  | 0.5 s, 498 MB  |
| Copying one frame to a bitmap          | 15 to 20 ms                             | 9 to 12 ms     |
| Sharpness of one frame cropped to 80 % | 35 ms on the CPU, 270 ms on the GPU     | 27 to 29 ms    |
| Uploading and merging 10 frames        | 0.38 s                                  | 0.26 to 0.29 s |
| LCNet100                               | 150 ms per run                          | 150 ms         |

An A4 page that fills the picture gets about 2885 pixels across, roughly 350 dpi, against 2160 and 260 dpi at 4K. This is what the SDK asks for by default. One frame cropped to 80 % takes 32 MB, so few of them can wait at a time.

Not measured: image quality, heat over longer use, iPhones, and phones with less memory.

### The same phone, scanning

Three captures with `/scanner.html` at 3072 x 4080, with the version that ran everything in one worker, took 2 s at most after the shutter and wanted a noise of 0.003. They are why this was changed. Medians per capture; "alone" leaves out the time in which the step waited for another one.

| Step                                   | From start to end | Alone         |
| -------------------------------------- | ----------------- | ------------- |
| Finding the page (`detect`)            | 530 to 565 ms     | about 380 ms  |
| Scoring one frame (`score`)            | 248 to 285 ms     | the same      |
| Opening a stack (`open`)               | 550 to 585 ms     | 47 to 106 ms  |
| Aligning one frame (`align`)           | 496 to 1116 ms    | 114 to 330 ms |
| Merging one frame (`merge`)            | 1580 to 2466 ms   | 157 to 226 ms |
| Reading the stack (`read`)             | 746 to 822 ms     | 266 to 277 ms |
| Comparing its sharpness                | 430 to 500 ms     | not separated |
| Loading the model, start to first page | 1382 ms, 1851 ms  |               |

The stacks ended with 4, 3 and 3 frames and a noise of 0.0018, 0.0023 and 0.0028. That makes 0.0036 to 0.0048 for a single frame, less than the simulation has in good light (0.006).

- **Merging is not slow, it waited.** Four fifths of the time of a merge was a detection or a score that ran in between.
- **People held still for long because the steadiness started over.** While frames were collected, detections ended 1.0 to 1.4 s apart. More than 1 s apart counted as a new start. One capture took 11 s to fire that way. Another took 49 s, probably for the same reason; its log lacks the times to prove it.
- **The model takes 150 ms, a detection 380.** The rest is most likely the shrinking of the full picture.

### What the sharpness numbers measured

The lab said 35 ms on the CPU and 270 ms on the GPU, and the scanner takes 250 to 280 ms. The lab's CPU number came from one bitmap, drawn again and again at 1024 pixels on its long side, with the first run left out. The scanner draws every new picture twice, once for the rows and once for the columns, into a canvas that lives in main memory. Most likely the browser fetches the whole picture from the GPU for each of them. The GPU number of the lab uploaded and read back the full picture, which nobody needs.

`/speed.html` measured the ways to do this on real camera frames, see the next section.

### The same phone, with two workers

The first version with two workers and the noise driven capture: six captures in two visits, and one run of `/speed.html`, all at 3072 x 4080.

| What                            | Before                      | With two workers              |
| ------------------------------- | --------------------------- | ----------------------------- |
| Page at rest until taken        | several seconds, once 11 s  | 0.9 to 1.4 s                  |
| Shutter until taken             | 2.0 to 2.7 s                | 5 to 18 ms                    |
| Shutter until the page is ready | 3 to 4 s                    | 1.4 to 2.4 s                  |
| Result                          | stacks of 3 and 4 frames    | the sharpest frame, six times |
| Noise of one frame              | 0.0036 to 0.0048 (computed) | 0.0048 to 0.0087              |

No capture was noisy enough to be merged, so the longer hold has not been seen on a phone yet.

| Reading a camera frame (I420, 2458 x 3264 of it) | Alone  | While the model runs |
| ------------------------------------------------ | ------ | -------------------- |
| Bitmap, then canvas (as it was)                  | 252 ms | 185 ms               |
| Canvas from the camera frame                     | 368 ms | 245 ms               |
| **`copyTo`, brightness plane**                   | 37 ms  | 28 ms                |
| WebGL from the camera frame                      | 167 ms | 119 ms               |
| WebGL, read behind a fence                       | 142 ms | 112 ms               |
| Bitmap, then WebGL                               | 179 ms | 135 ms               |

| Small picture for the detection | Alone            |
| ------------------------------- | ---------------- |
| Canvas (as it was)              | 286 ms           |
| WebGL                           | 132 ms           |
| `createImageBitmap` with a size | 92 ms            |
| `copyTo`, then the CPU          | not measured yet |

| Step              | Total   | Shaders | Upload | Passes | Readback | Rest   |
| ----------------- | ------- | ------- | ------ | ------ | -------- | ------ |
| Merging one frame | 142 ms  | 0       | 25 ms  | 40 ms  | 60 ms    | 22 ms  |
| Reading the stack | 894 ms  | 30 ms   | 0      | 271 ms | 437 ms   | 156 ms |
| Straightening     | 577 ms  | 48 ms   | 195 ms | 70 ms  | 257 ms   | 8 ms   |
| The look          | 1386 ms | 266 ms  | 112 ms | 86 ms  | 157 ms   | 765 ms |

The model alone takes 117 ms, and 198 ms while the other worker merges.

What was changed because of it. **None of it has been measured on a phone yet:**

- The sharpness, the noise and the small picture for the detection come from the camera's own planes. A canvas is only used where a browser has none.
- A frame is copied (25 ms) only when it is kept.
- The "rest" of the look was JavaScript that measures the paper, most of it running for the first time. It takes a third of the time now, with the same result, and runs once on a made-up page while the model loads. So do the shaders.
- The straightened page stays on the GPU for its look, which saves the upload.
- The corners of the finished picture are looked for in a small copy that was made when the frame was scored.

Two surprises:

- **Loading took 4.6, 10.1 and 11.5 s,** against 1.4 s before. It was not the code: on a computer both versions load in the same time, and the speed page, which shares no scanner code, was the slowest. The lab sent the WASM file uncompressed, 14.8 MB, so the Wi-Fi is the likely reason. The lab now compresses it to 3.8 MB, and the report lists downloads, compiling and the model's start one by one.
- **The clocks of page and workers were 74 s apart** in the second visit, most likely because the phone had slept in between. In dim light the capture would have ended without its longer hold. The page now tells each worker its time.

**ISO and exposure time cannot be used.** The browser reported ISO 100 and 8.3 ms for every capture. Nothing is decided by them.

## Third visit: the fast capture, 2026-12-28

The same phone at 3072 x 4080, eight automatic captures in two visits, the second one in dimmer light.

| What                             | Result                                     |
| -------------------------------- | ------------------------------------------ |
| Model ready                      | 0.8 s, 6 MB over the network               |
| First outline after the start    | 0.5 and 0.7 s                              |
| Page lies still to picture taken | 0.4 to 1.1 s, median 0.6 s                 |
| Shutter to picture taken         | 7 to 33 ms                                 |
| Shutter to page ready            | 1.0 to 1.8 s, median 1.4 s                 |
| Of that, the look of the page    | 0.6 to 1.2 s                               |
| Brightness of a frame, `copyTo`  | 29 ms, against 308 ms through a canvas     |
| Small picture for the detection  | 39 ms from the planes, 272 ms by canvas    |
| Noise of one frame               | 0.0025 to 0.0049, also in the dimmer light |
| Exposure time                    | 1.5 ms, and 33 ms in the dimmer light      |

- All eight used a single frame. **Merging noisy frames has never run on a phone.**
- In dimmer light this phone exposes longer instead of getting noisier. The risk there is motion blur, which merging does not remove; choosing the sharpest frame helps.
- The exposure time is read when the camera starts and does not change during a visit, and ISO is always 100.

## Our own model against DocAligner, 2026-12-28

The same phone at 3072 x 4080, one visit to `/scanner.html` per model. With our own model all ten pages were found and taken automatically, and no corner had to be corrected by hand. One look for the page took 166 ms, against 291 ms with DocAligner, and the shutter fired 0.52 s after the page came to rest, against 0.77 s. These are medians: of the looks shortly before each picture (65 and 45), and of the time from rest to the shutter in the automatic captures (10 and 8; DocAligner's ninth capture was by hand, with no page in view). The pages were not the same in both visits, so this compares the speed and not how well pages are found.

## Fourth visit: setting the exposure by hand, 2026-12-28

The same phone and size, two runs of `/exposure.html` under a lamp in the evening. **A page can set exposure time and ISO.** They work given together and one after the other.

| What                                       | Result                            |
| ------------------------------------------ | --------------------------------- |
| A new exposure shows after                 | 290 to 490 ms, 9 to 15 frames     |
| Back to automatic shows after              | 250 to 330 ms                     |
| As bright as automatic                     | 10 ms at ISO 907 and 913          |
| A quarter of the time                      | 20 to 21 % of the light           |
| Four times the ISO, from about 910 to 3650 | 2.85 to 2.89 times the light      |
| What the browser says in automatic mode    | 8.3 ms at ISO 100, which is wrong |
| What it says right after setting           | what was set                      |
| Exposure compensation of -2 stops          | works, 26 % of the light          |

| Exposure, lying still | Light of automatic | Noise of one frame | Sharpness      | Stripes      |
| --------------------- | ------------------ | ------------------ | -------------- | ------------ |
| 33 ms at ISO 276      | 95 to 99 %         | 0.0025, 0.0026     | 0.0217, 0.0225 | 0.2 to 0.3 % |
| 20 ms at ISO 456      | 95 to 99 %         | 0.0025, 0.0026     | 0.0225, 0.0230 | 0.2 to 0.3 % |
| 10 ms at ISO 910      | 95 to 99 %         | 0.0027, 0.0028     | 0.0226, 0.0241 | 0.2 to 0.4 % |
| 8.3 ms at ISO 1100    | 96 to 100 %        | 0.0028, 0.0029     | 0.0222, 0.0234 | 0.3 to 0.4 % |
| 5 ms at ISO 1820      | 94 to 98 %         | 0.0041, 0.0041     | 0.0216, 0.0233 | 0.3 to 0.4 % |
| 2.5 ms at ISO 3640    | 60 %               | 0.0072, 0.0071     | 0.0217, 0.0243 | 0.6 to 0.8 % |

| Moving from side to side | Sharpness, first run   | Second run, more movement |
| ------------------------ | ---------------------- | ------------------------- |
| 33 ms                    | 0.0212 (lowest 0.0181) | 0.0177 (lowest 0.0122)    |
| 10 ms                    | 0.0225 (lowest 0.0216) | 0.0216 (lowest 0.0181)    |

- **10 ms costs practically nothing here,** and is half a period of 50 Hz mains, so lamps leave no stripes.
- **Above ISO 1800 or so the light no longer keeps up.** The scanner goes to ISO 2000 before it exposes longer.
- The exposure time the browser tells may be that of the moment the camera opened: 1.5 ms in good light, 8.3 ms here, 33 ms in dim light. The scanner uses it for a first guess only, and then measures.

The scanner's own exposure limit came out of these numbers. In a simulation with the delays above, a page that lies still from the first moment waits 0.6 s longer for its first picture, and 1.2 s when the first guess is far off. Once the camera has run for a moment, the limit adds no time.

## Fifth visit: pages with the exposure limit, 2026-12-28

The same phone and size, `/scanner.html` under a lamp. **The exposure limit burnt out pages.**

| Limit | Pages | Brightness of the page | 0.82 or more | Exposure time                     | Changes |
| ----- | ----- | ---------------------- | ------------ | --------------------------------- | ------- |
| off   | 3     | 0.67 to 0.71           | none         | unknown                           | none    |
| 10 ms | 14    | 0.58 to 0.98           | 9            | 10 ms four times, 20 six, 30 four | 27      |
| 5 ms  | 4     | 0.78 to 0.89           | 3            | 10 ms once, 20 three times        | 8       |

- **Six pages had 0.94 to 0.98 and a noise of 0 to 0.0019:** burnt out paper, where thin and light print is lost. The noise with the limit off was 0.0037.
- **The light hardly changed.** Computed back from exposure and brightness, the pages of the 10 ms visit needed about ISO 1030 to 1310 at 10 ms for a brightness of 0.67; one that was too burnt out to tell is left out. Every page could have kept the limit.
- **Between the pages the scanner took dark surroundings for less light,** 5 to 31 % of what it wanted, and went up to 30 ms at ISO 5333. The next page then came into view in that exposure, and its brightness became the new target, up to 0.85. Twice the log shows exactly the 1.43 and 1.44 that a white picture has against that target. With half a stop allowed on top, a page at 0.97 counted as right.
- **The phone squeezes highlights.** 1.6 times the light of automatic mode still counted in full, 2.4 times came out as 0.95 and 3.4 times as 0.97.

The rules were changed after this visit, see D6b in the design. In a simulated visit with ten pages the old rules burn out most pages at 30 ms, as the phone did. The new ones keep all of them between 0.46 and 0.74 at the limit, the darkest being a coloured page at 5 ms. The sixth visit tried them.

## The first capture that wanted to merge, 2026-12-28

The same phone at 3072 x 4080. One of nine captures was noisy (0.015 to 0.019, at a brightness of 0.46) and was to be merged. One frame of five fitted, so the page is a single frame (`too-few-aligned`).

- **All four failures had the first frame in them.** Replaying the queue with the sharpness from the report gives the pairs: the first frame against three later ones, a new start from the third, one success without the first frame, then the first frame once more. The report does not name the pairs, so this is worked out, not read off.
- **That first frame came 3 s before the shutter, most likely before the page was at rest.** A page at rest is taken after about half a second. In simulations a page that is turned by up to 4 degrees, tilted by up to 5 and up to 9 % further away failed the same way in 4 of 12 tries, all of them against the first frame. Noise, blotches, a fixed pattern, low contrast, little print, a changing focus and a trembling hand alone did not cause a single failure. A strong shadow edge caused one in three.
- **The noise may not be noise.** The other pages in the same minutes had 0.003 to 0.004, and less light explains about 0.006. In the fourth visit even ISO 3640 gave only 0.007. A printed or structured surface measures as noise too, and merging does not remove it.

Since then alignment starts from the page's corners, and an odd reference is given up after two frames. The half-size pictures for it come from the camera's planes instead of a canvas. The sixth visit tried it.

## Sixth visit: both fixes, 2026-12-28

The same phone and size, our own model, under a lamp. `/scanner.html` with 10 ms and with the limit off, then "Only test merging" on `/speed.html`.

| Median                          | 10 ms, 9 pages         | Off, 7 pages           |
| ------------------------------- | ---------------------- | ---------------------- |
| Brightness of the page          | 0.62 (0.57 to 0.75)    | 0.73 (0.70 to 0.75)    |
| Noise of one frame              | 0.0036                 | 0.0031                 |
| Sharpness of the sharpest frame | 0.060 (0.053 to 0.073) | 0.062 (0.035 to 0.065) |
| At rest until the shutter       | 0.52 s                 | 0.45 s                 |
| Shutter until the page          | 1.4 s                  | 1.1 s                  |

- **No page burns out any more,** and all nine were taken at 10 ms, with 7 changes of the exposure.
- **The limit gains little in this light.** Two pages without it were less sharp (0.035 and 0.042). That may be movement or a page with little print; the numbers do not tell. The pages were not all the same in both rounds. So the limit stays an option that is off.
- **Frames fit over each other.** In a forced merge of 4 s, in normal light, 6 of 6 frames fitted, and the noise went from 0.0046 to 0.0023. `align` took 44 to 352 ms and `merge` 306 to 732 ms, so about 0.7 s for each frame. The 1.5 s of a noisy capture are enough for about two more frames, not for the four that the simulation promised.
- A capture in really dim light has not been merged on a phone yet.

## Seventh visit: the phone test, 2026-12-28

A Pixel 10 Pro XL at 3072 x 4080, version 0.1.0 with our own model, on the page `/phone-test/`. Four steps with the same page. **The page of the moving hand came out blurred,** and small print on it could not be read. The other three were fine.

| Step         | At rest until the shutter | Shutter to picture | Frames scored | Sharpness      | Noise of one frame | Brightness |
| ------------ | ------------------------- | ------------------ | ------------- | -------------- | ------------------ | ---------- |
| Lying still  | 0.57 s                    | 12 ms              | 8 of 8        | 0.044 to 0.055 | 0.0039             | 0.75       |
| Moving hand  | 0.45 s                    | 8 ms               | **3 of 51**   | 0.016 to 0.031 | 0.0033             | 0.84       |
| Dim light    | 0.45 s                    | 2 ms               | 7 of 7        | 0.033 to 0.047 | 0.0030             | 0.83       |
| Merging test | 0.17 s, by hand           | 4.0 s, forced      | 18 of 22      | 0.011 to 0.057 | 0.0036             | 0.70       |

- **The scanner stopped looking.** The last of the three scores began 1.75 s before the shutter, while the phone was still moving. The next 48 frames were dropped within 0.4 ms each. The page took 2916 x 3970 pixels, so the memory limit left room for two frames. The second and the third were both kept, nothing merges clean frames, and no room was left for a fourth. A test with these scores stops at the third frame as well.
- **Nothing looked at blur.** One frame had little noise, so it was good enough. Blur even lowers the noise.
- **The shutter took a slow movement for rest.** Up to 5 mm in 0.3 s count as steady.
- **The dim step was not dark enough** to need merging: its noise was the lowest of all.
- **All 4 of 4 frames fitted in the merging test,** and the noise went from 0.0036 to 0.0019.

What was changed is in D6 of the design, and what it does in simulations in [the benchmark](benchmark.md#a-moving-hand). **It has not been tried on a phone yet.**

## First iPhones, 2026-12-28

Version 0.1.0 through the page `/phone-test/`, one visit each. **0.1.0 is not usable on an iPhone.**

| Phone     | System, browser    | Size of the picture | One look for the page | Outline and shutter                | Black pages               | Merging step                                         |
| --------- | ------------------ | ------------------- | --------------------- | ---------------------------------- | ------------------------- | ---------------------------------------------------- |
| iPhone 17 | iOS 27.2, Chrome   | 3024 x 4032         | 35 ms                 | outline off, never fired by itself | none                      | 2 of 15 frames fitted, no loss                       |
| iPhone 13 | Safari 27.2        | 3024 x 4032         | 95 ms                 | outline off, never fired by itself | 1 of 4: the merging step  | graphics context lost                                |
| iPhone 11 | Brave, engine 27.2 | 3024 x 4032         | 80 ms                 | outline off, never fired by itself | 3 of 4: all but the first | graphics context lost, in the step in dim light, too |

- **The pictures lay on their side.** `new VideoFrame(video)` drops the rotation in WebKit, and nothing says so. That is why the outline was off and the shutter never fired.
- **A part cut out of a frame was the whole picture, squeezed.** That is a second fault in WebKit. Alignment and merging therefore saw different parts, which explains the 13 frames that did not fit on the iPhone 17. The page also moved by about 578 pixels, which would be enough as well. Both faults show in WebKit on Linux, too.
- **A bright frame can become a black page.** On the iPhone 13 a brightness of 0.45 and a noise of 0.0055 were measured, and the page was completely black.
- **After a gap of about 1.4 s every frame of the iPhone 11 had exactly brightness 0 and noise 0.** Before that, its first frames had an impossible noise of 0.5 and 1.6. The reason for those is not known.
- **Most likely iOS ends the process that holds the graphics, for want of memory.** That is an assumption.

What was changed is in D6c of the design. **It has not been tried on an iPhone yet.**

## iPhone 13 Pro, 2026-12-29

Version 0.1.2 through `/phone-test/`, one visit. iOS 18.7, Safari 27.2, picture of 3024 x 4032, one look for the page 100 ms.

- **Confirmed: pages are upright,** with the right edges and easy to read in all three steps. The picture was taken after 0.23 to 0.36 s, and the page was ready after 1.0 to 1.4 s.
- **Not solved: four captures ended in `graphics-lost`, and the page crashed twice.** No black page was handed out.
- **The shutter never went off by itself.** The report does not tell whether it failed or somebody was faster.
- **The limit of 8 megapixels after a loss did nothing,** because the pages had 6.6 to 7.6.

What was changed is in D6c of the design. **It has not been tried on an iPhone yet.** The phone test has a long test for it: ten pages in a row as usual, then ten with `memory: 'low'`.

## iPhone 17 and iPhone 13 Pro, 2026-12-29, evening

Versions 0.1.3 through `/phone-test/`, one visit each: iPhone 17 (iOS 27.2.1, Chrome) and iPhone 13 Pro (Safari 27.2). Both 3024 x 4032 at first.

- **The shutter never went off by itself, on either.** In the step with the moving hand the iPhone 17 saw the page in 398 of 457 looks over 33 s, and neither a hint nor a picture came. In the reports of 2026-12-28 it is the same.
- **Most likely cause: the browser tells the same time for every picture of the camera.** The specification of `requestVideoFrameCallback` allows 0 for live streams. An observation that is not newer than the last one is ignored, so everything stopped after the first look. A test that holds the time still in Chromium shows the same: no picture. The reports do not hold the times themselves; from now on they do ("times" in the row "Frames").
- **It cost sharpness as well.** Without a steady page nothing is collected before the shutter, so the page came from the first two frames after the tap instead of the sharpest one of many.
- **The iPhone 13 Pro lost its graphics once,** in dim light. The page was made again, and it did not crash. After that, both rounds of the long test made 10 of 10 pages in 0.6 to 0.9 s without a loss. Both ran with the smaller camera picture, because the loss came before. So they say nothing about memory at full size.
- **Not explained: wrong edges** on the iPhone 17, and one step on the iPhone 13 Pro in dim light. These reports hold no pictures.

What was changed is in D6d of the design. **It has not been tried on an iPhone yet.** With it iPhones collect frames before the shutter for the first time, which takes more memory than before.

## Galaxy S22, 2026-12-29

Version 0.1.3 through `/phone-test/`, one visit. SM-S901B with a Samsung Xclipse 920, Android 16, Chrome 159, 8 GB, picture of 3060 x 4080. It felt slow, and the outline jumped.

- **One look for the page took about 420 ms,** three to four times as long as on the Pixel 10 Pro XL. Most of it is the model: the search in the finished picture, which copies nothing, took 315 to 440 ms.
- **It tried to merge in every step and never did.** Noise was 0.030 to 0.047. Opening, aligning and merging took 1.4 to 3.5 s per page, and each came from a single frame (`too-few-sharp`).
- **A page was ready after 4.8 to 6.8 s,** 2.0 to 2.4 s of it for the look of the page.
- **The long test crashed the browser page after 7 pages.** The time per page rose from 5.2 to 19.9 s, and the pages took 203 MB. No graphics context was lost. Memory or heat are likely, neither is proven.
- **The edges of the finished page were wrong in all three steps.** Those corners are looked for again in the finished picture, so slowness hardly explains it. The report holds no pictures.

What was changed is in D6e of the design. **It has not been tried on a phone yet.** The long test now notes the steps and the memory of every page.

## Galaxy S22 and Pixel 10 Pro XL, 2026-12-30

A preview of 0.1.5 with a prototype that collects the sharpest frames in a queue and works on them afterwards. One visit each, the same page on both, with a dark bar along its lower edge. No long test.

- **The smaller camera picture of 0.1.5 made the Galaxy worse.** From the third step on it delivered 1920 x 2560. In dim light the sharpness was 0.029 instead of 0.10 at full size the day before, and the page could not be read. Judging one frame took about 1000 ms instead of 220, one look for the page 740 instead of 440. The reason is not known; the frame format of that size was not recorded. Slow phones keep the full size now, which has not been tried on a phone yet.
- **Merging took the Galaxy about 5 s.** The first page was ready after 12.7 s, because a phone only counts as slow after five looks.
- **The queue has little to choose from on a slow phone.** Judging a frame at full size takes 140 to 480 ms there, so 4 to 8 frames were seen per page. The Pixel saw 10 to 89.
- **The person called the edges partly or fully wrong in all three steps on the Galaxy, and right in all three on the Pixel.** On the Galaxy the search in the finished picture put a lower corner too high in all four scans, as if the page ended at the dark bar. The corners from the live picture replaced it each time, which helped but was not exact. In the step with the moving hand the upper edge cut through the logo.
- **The Pixel was good throughout:** right edges, easy to read, ready after 1.3 to 2.0 s.
- **Most likely why: a dark bar on a floor of nearly the same colour.** The same model on a simulated page with such a bar, 80 pictures each, put a lower corner at the bar in 57 % of the whole pictures when floor and bar had the same dark blue, and in 20 % of those cut to the page (29 % with noise). On light, brown, black and grey floors it was 0 %. Noise or blur alone caused next to nothing. The two phones were not tried on the same floor.

## Galaxy S22, Pixel 10 Pro XL and iPhone 17 Pro, 2026-12-30

Version 0.1.7 through `/phone-test/`, one visit each. The answers were the same on all three: right edges and easy to read in all three steps. The page was a white one without a coloured bar. A page with a dark bar on a dark background was tried as well, by eye only, and came out right.

- **The Galaxy made 20 of 20 pages in the long test,** without a crash. A page took 3.1 to 6.0 s at full size and 2.6 to 3.0 s with `memory: 'low'`. One look took 260 to 300 ms with the new model, 420 before.
- **It tried to merge in three steps and never did,** because only the fourth found it slow. The person held still for 1.5 s instead of 0.3 s, and the page was ready after 4.2 to 4.8 s instead of 3.4 s. Noise was 0.028 to 0.048.
- **The Pixel was good throughout:** ready after 0.8 to 1.8 s, 20 of 20 pages in 0.9 to 2.0 s.
- **The iPhone took a picture by itself for the first time,** in the first step. In the others somebody tapped. `too-dark` showed in all three, while the page in the captured frames had a brightness of 0.42, 0.26 and 0.07. In the first two its noise was only 0.006 and 0.009. In one of them `page-cut-off` and `no-page` were in the way as well. In the last, nearly black step the page was found in 28 of 198 looks. A page was ready 0.7 to 0.8 s after the shutter. No long test, and no pictures in the report.

What was changed is in D6e and D9 of the design. **It has not been tried on a phone yet.**

## Galaxy S22 and Pixel 10 Pro XL, 2026-12-30, evening, and iPhone 13, 2026-12-31

Version 0.1.8 through `/test/`, one visit each. Right edges and easy to read in all three steps on every phone, and every picture but the one in the merging step was taken by itself.

- **The Galaxy merged frames for the first time,** 5 of them in dim light at a noise of 0.064, after which it was 0.042. The page was ready after 8.9 s, because the stack ran until the time was up instead of stopping at 4 frames. Without merging it took 3.0 to 4.2 s, of which the enhancement 2.3 to 2.7 s.
- **The Pixel** was ready after 1.4 to 2.4 s.
- **The iPhone made 20 of 20 pages in the long test,** in 0.5 to 0.8 s and without a loss. In the first step it had lost its graphics once and restarted the camera by itself, so all pages come from the smaller camera picture of 1920 x 2560. This says nothing about memory at full size.
- **Two of the four pages of the iPhone were light blue,** with white paper at about 134, 192, 255. The scanner took the cast for coloured paper. Why the picture was that blue is not known. The two in dimmer light were white.

The paper is made white in such a case now, see D8 of the design. **It has not been tried on a phone yet.**
