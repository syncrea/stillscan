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

`/speed.html` measures the ways to do this on real camera frames, each alone and next to a running model. It has not run on a phone yet.

### What to expect of the version with two workers

Not measured on a phone. See [the simulated timing](benchmark.md#how-long-people-hold-still).
