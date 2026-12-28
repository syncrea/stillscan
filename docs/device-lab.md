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
- Sharpness is scored on the CPU, because reading a result back from the GPU costs more than it saves.
- Ten frames of 1728 x 3072 need 212 MB. The first limit of 150 MB would have kept only seven.
- The camera also reports a maximum of 4080 x 3072. A 4:3 picture that large would show an A4 page with up to 1.4 times more pixels per side. Whether it is granted, and how fast, is not measured yet.

Not measured: image quality, heat over longer use, iPhones, and phones with less memory.
