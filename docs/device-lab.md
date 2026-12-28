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
- Sharpness is scored on the CPU from a sample of the page. The CPU times in these tables were measured on a picture scaled down to 1024 pixels on its long side, the GPU times on the full one, so they do not compare the two directly.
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
