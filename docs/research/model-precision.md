# Should the page detection model ship in 8 or 4 bits?

Tried in December 2026 with `page-detector-256-fp16.onnx` and onnxruntime-web
1.31.1. The scripts are in [model-precision/](model-precision/).

## Answer

- **For the download: yes, after the next training.** With weights in 8 bits the
  model is 1.08 instead of 2.09 MB (brotli). With 4 and 8 bits mixed it is
  0.81 MB. On real photographs both get about 0.2 points fewer pages right,
  nearly all of them white pages on white sheets.
- **For speed: only a little.** Small weights alone change nothing. Computing
  18 suitable layers in 8 bits saved 12 to 13 % per run on a desktop. Computing
  everything in 8 bits is almost twice as slow and loses pages.
- **All weights in 4 bits: no.** That gets 91.2 instead of 98.0 % of the pages
  right, and 22 instead of 83 % on white sheets. Do not confuse it with the mix
  above, where only the six layers that suffer least have 4 bits.

**What came of it, on 2026-12-30:** the next model was trained with 4 and 8 bit
weights in the loop, and ships like that. It loses nothing against its own 16 bit
file: 97.9 and 97.7 % on SmartDoc. Rounding afterwards cost 0.1 to 0.3 points
again. See the [report](../../training/reports/balanced.md#4-and-8-bits). All
numbers below are from the model before, and "today" is that model.

The table below is from simulated scenes. The variants were then scored on real
photographs, see [SmartDoc](#smartdoc). **No phone was used.**

## SmartDoc

All 24,889 frames (150 clips), scored with the training's own code. "Right" is
an overlap with the true page above 0.9. The range holds 95 % when whole clips
are drawn again, because frames of one clip resemble each other.

| Variant                       | Right   | Change in points       | On a pile of white sheets | Median corner error | ms per run | ms to start |
| ----------------------------- | ------- | ---------------------- | ------------------------- | ------------------- | ---------- | ----------- |
| **16 bits, as today**         | 97.98 % |                        | 82.9 %                    | 0.47 px             | 23.5       | 19          |
| Weights in 8 bits (`w8`)      | 97.75 % | -0.23 (-0.44 to -0.07) | 80.3 %                    | 0.48 px             | 23.5       | 15          |
| Weights in 4 and 8 bits       | 97.81 % | -0.17 (-0.36 to 0.00)  | 80.9 %                    | 0.48 px             | 23.5       | 17          |
| Computing 18 layers in 8 bits | 97.78 % | -0.20 (-0.45 to +0.04) | 80.3 %                    | 0.48 px             | 20.3       | 25          |
| Weights in 4 bits             | 91.24 % | -6.74 (-9.31 to -4.38) | 22.3 %                    | 0.61 px             | n/m        | n/m         |

- **The loss is small but real for `w8`,** and all of it is on the pile of white
  sheets, where the model is weakest already. On each of the other four
  backgrounds the three small variants got as many pages right as today, or a
  few more.
- **The three cannot be ranked.** They differ from each other by less than
  chance does.
- **Weights in 4 bits only work for some layers.** In the mix, six layers have
  4 bits and hold half of all weights. The 48 that suffer most keep 8.
- Pixels are those of the 256 x 256 input. The step that moves the corners onto
  the paper's edges was not part of this.
- Times are medians of 300 runs in headless Chromium 161 on the desktop named
  below, one thread, with little else running. A second run and WebKit gave the
  same picture.
- `smartdoc.py` and `smartdoc-summary.py` make this table.

## Results

500 pictures with a page and 200 without. Corner errors and shifts are shares
of the picture's long side, over all corners. "Lost" are pages that the 16 bit
model finds and the variant does not. Times are medians of 150 runs.

| Variant                               | Raw MB | gzip MB | brotli MB | Pages found (lost) | False finds | Error: median, p95 | Shift: median, worst | ms per run |
| ------------------------------------- | -----: | ------: | --------: | -----------------: | ----------: | -----------------: | -------------------: | ---------: |
| **16 bits, as today**                 |   2.40 |    2.20 |      2.09 |            441 (0) |           9 |    0.144 %, 1.34 % |                    – |       27.8 |
| 32 bits                               |   4.74 |    2.79 |      2.30 |            441 (0) |           9 |    0.144 %, 1.34 % |         0.000 %, 0 % |       27.3 |
| **Weights in 8 bits** (`w8`)          |   1.25 |    1.10 |      1.08 |            444 (0) |           8 |    0.153 %, 1.31 % |       0.025 %, 6.8 % |       27.2 |
| Weights in 7 bits                     |   1.25 |    0.97 |      0.94 |            439 (2) |           8 |    0.146 %, 1.35 % |       0.040 %, 9.9 % |        n/m |
| Weights in 6 bits                     |   1.25 |    0.85 |      0.79 |            439 (4) |          12 |    0.155 %, 1.33 % |       0.059 %, 9.9 % |        n/m |
| Weights in 5 bits                     |   1.25 |    0.76 |      0.66 |            437 (7) |          11 |    0.172 %, 1.33 % |       0.091 %, 2.9 % |        n/m |
| **Weights in 4 and 8 bits** (`w4-w8`) |   1.08 |    0.87 |      0.81 |            443 (0) |           8 |    0.153 %, 1.31 % |       0.026 %, 6.8 % |       27.6 |
| Large layers 4 bits, others 8         |   1.01 |    0.77 |      0.69 |           436 (16) |           6 |    0.196 %, 1.48 % |       0.126 %, 9.9 % |        n/m |
| Weights in 4 bits                     |   0.92 |    0.65 |      0.56 |           413 (31) |           0 |    0.334 %, 1.32 % |        0.243 %, 28 % |       27.5 |
| **Computing 18 layers in 8 bits**     |   1.33 |    1.13 |      1.10 |            443 (0) |           9 |    0.151 %, 1.32 % |       0.031 %, 6.8 % |       24.2 |
| Computing 26 layers in 8 bits         |   2.24 |    1.58 |      1.44 |           369 (76) |           0 |    0.261 %, 1.32 % |        0.208 %, 25 % |       25.7 |
| Computing everything in 8 bits        |   1.49 |    1.16 |      1.13 |          326 (125) |           0 |    0.298 %, 1.38 % |        0.235 %, 38 % |       51.1 |

"n/m": not measured. These compute in floats like `w8`. Weights of 5 to 7 bits
are stored in bytes, so only compression makes them smaller. The 4 bit time is
that of the file with DequantizeLinear.

- Pages can be won as well as lost, so "found" and "lost" need not add up.
  Three pages more or less are chance: every difference between the bold rows
  is in the group of pages that are cut off.
- `w8`, `w4-w8` and the 18 layers raise the median error by about 0.01 % of the
  long side, 0.06 pixels of a 640 pixel picture. That is measurable (95 % range
  0.003 to 0.012 %) but far below anything visible. Their 95th percentile did
  not get worse.
- The worst shift of 6.8 % is one corner of one dim page in all three. The 16
  bit model has that corner wrong by 9.8 %, the variants by 6.5 %. The next
  largest shift is 0.8 %.
- The SDK then moves the corners onto the paper's edges. After that step the
  median error is 0.046 to 0.047 % for all of the bold rows, and the median
  shift 0.005 %.

Per group, the 16 bit model finds all of 100 usual, 100 dim, 100 noisy and 100
turned pages, and 41 of 100 that are cut off. The bold variants find the same
400 and 43 or 44 cut off ones.

## 1. Half precision is only a way of storing

ONNX Runtime turns the 16 bit weights into 32 bit floats when it loads the
model. Its own profile from the shipped WASM file shows every one of the 52
`Conv` running on `float` inputs, and only two casts at the outputs are left.
WASM has no half precision arithmetic there.

So the bits in the file do not change the speed. Variants with 32, 16, 8 and 4
bit weights all ran in 27 to 28 ms. They do change how long starting the
session takes, by milliseconds: 24 ms today, 19 with `w8`, 22 with `w4-w8`, 12
with 32 bits.

## 2. Small weights and integer computing are two things

**Small weights.** Two ways to turn them into floats were tried:

- `DequantizeLinear` is the usual one. ONNX Runtime does not work it out in
  advance. It keeps 54 of these nodes and runs them for every picture, which
  takes 0.5 ms for 8 and 1.1 ms for 4 bits.
- `Cast` and `Mul` do the same sum, and ONNX Runtime does work them out while
  loading. What then runs is the same network as today. This needs no change in
  the SDK, and 8 bits need no newer opset. 4 bit tensors need opset 21.

**Integer computing.** One node of each kind was loaded in the shipped WASM
file:

| Operator                     | 8 bits          | 4 bits              |
| ---------------------------- | --------------- | ------------------- |
| `QLinearConv`, `ConvInteger` | yes             | no, ONNX forbids it |
| `MatMulNBits`                | yes             | yes                 |
| `DequantizeLinear`, `Cast`   | yes             | yes                 |
| `HardSwish`                  | no, only floats | no                  |

**A convolution cannot compute in 4 bits.** The
[documentation](https://onnxruntime.ai/docs/performance/model-optimizations/quantization.html)
also names only MatMul and Gather for 4 bits. The large 1 x 1 layers could be
rewritten as `MatMulNBits`, with transposes around them. That was not tried.

Why 8 bits gain so little here:

- Depthwise layers are much slower in 8 bits than in floats in this WASM file.
  In a profile of the network with everything in 8 bits, the convolutions took
  42 ms instead of 28 ms. The 1 x 1 layers were only about 9 of these 42.
- Every convolution is followed by `HardSwish`, which only exists in floats. So
  each 8 bit layer has to be converted before and after.
- 1 x 1 layers do gain: about 17 ms became 9, and conversions took back 4.

## 3. How the variants were made

- Weights are rounded per output channel. Below 8 bits, the factor that loses
  least is searched. Biases stay in 16 bits.
- `w4-w8`: each layer got 4 bits alone, and the change of the heatmaps was
  measured. The 48 layers that suffer most per weight have 8 bits. The six
  others have 4, and hold half of all weights.
- Integer variants use QDQ, `uint8` values and `int8` weights per channel. The
  ranges come from 64 pictures.
- "26 layers" are all large 1 x 1 layers. The first, last, depthwise and
  squeeze-and-excite layers stay in floats. "18 layers" leaves out the eight
  most sensitive as well, so three quarters of the work of the 1 x 1 layers is
  done in 8 bits. Its other weights are stored in 8 bits.

The table shows percentile calibration (99.99 %). The other two, pages found
(lost):

| Calibration | Everything | 26 layers | 18 to 20 layers | 12 or 13 layers |
| ----------- | ---------: | --------: | --------------: | --------------: |
| Minmax      |  113 (330) | 137 (306) |         442 (1) |         440 (1) |
| Percentile  |  326 (125) |  369 (76) |         443 (1) |         441 (1) |
| Entropy     |    0 (441) |  437 (10) |         437 (4) |         442 (1) |

In this table the other weights are stored in 32 bits. Which layers stay in
floats matters far more than the calibration.

Correcting the biases for the average rounding error was tried too. It halved
the shift of `w4-w8` but lost three pages, and it ruined the variant with 4 bits
in all large layers (9 pages found). The cause was not looked for, so it is not
recommended.

## 4. How it was measured

- **Pictures.** The repo's own generator drew them, 640 pixels on the long side:
  100 pages each that are usual, dim (4 to 15 % light), noisy, turned by 45 to
  315 degrees, and cut off by 1 to 10 %. The empty scenes run from dim to
  bright.
- **No overlap.** Calibration and all choices used 160 other pictures with other
  seeds. They come from the same generator, though, so the pictures are new but
  not of a new kind. Which variants to recommend was decided on the reported
  pictures.
- **The real path.** The SDK's code prepared the pictures and read the corners.
  The networks ran in the shipped WASM file, in Node.
- **Speed.** Headless Chromium 161 on an AMD Ryzen AI Max+ 395, one thread, in a
  new random order each round. Other work kept the machine busy (load 24 to 29
  of 32).

| Times in ms, median (5 to 95 %) | First run           | Second run          | WebKit, 100 runs    |
| ------------------------------- | ------------------- | ------------------- | ------------------- |
| 16 bits, as today               | 27.8 (26.1 to 33.3) | 45.6 (26.3 to 54.4) | 46.0 (25.0 to 55.0) |
| `w8`                            | 27.2 (25.9 to 32.3) | 45.4 (26.7 to 56.9) | 45.0 (25.0 to 52.0) |
| `w4-w8`                         | 27.6 (25.9 to 33.6) | 45.9 (26.5 to 54.5) | 44.0 (25.0 to 53.0) |
| 18 layers in 8 bits             | 24.2 (22.9 to 29.8) | 40.0 (22.9 to 50.2) | 40.0 (23.0 to 51.0) |
| Everything in 8 bits            | 51.1 (49.1 to 62.1) | 85.6 (48.6 to 98.9) | 89.0 (49.0 to 98.0) |

The second run was slower for all because of the other work. The relation stayed
the same: 12 to 13 % less for the 18 layers. Their session takes longer to
start, 31 instead of 24 ms.

**A desktop is not a phone.** ARM processors multiply bytes with other
instructions, and WASM hides the best ones. The 12 % can become more, nothing or
a loss there.

## 5. Other ways to be faster

Notes only, nothing of this was measured.

- **Relaxed SIMD** has a dot product for bytes and a fused multiply-add for
  floats. The shipped WASM file contains no such instruction. It would take our
  own build, and both kinds of networks would gain.
- **WebGPU** can compute in half precision where the device allows it. Its
  runtime is larger: 28.7 MB raw and 4.3 MB brotli instead of 14.8 and 2.45. The
  weights of `w8` become 32 bit floats, so `w8` would lose half precision there.

## 6. The runtime is the larger part

With brotli, the runtime is 2.45 MB and the model 2.09 MB. A build with only the
operators and types of this model would save about as much as a smaller model,
or more. The ONNX Runtime project
[describes how](https://onnxruntime.ai/docs/build/custom.html) but gives no
sizes for the web. Published numbers for phones:

- An Android library went from
  [9.9 to 4.2 MB compressed](https://github.com/cantoo-scribe/capacitor-onnx/blob/HEAD/docs/reduced-onnx.md)
  with a reduced set of operators, 57 % less.
- In 2020 the smallest build for MobileNet was
  [within 1 % of TensorFlow Lite's](https://opensource.microsoft.com/blog/2020/10/12/introducing-onnx-runtime-mobile-reduced-size-high-performance-package-edge-devices/),
  for which its page names [0.38 MB](https://developers.google.com/edge/litert/guide/reduce_binary_size).

57 % less would be about 1.05 MB instead of 2.45, so 1.4 MB saved. **This is an
estimate, nothing was built.** The price is high: we would build and publish
ONNX Runtime ourselves for every version, and other models such as DocAligner or
an app's own would only run if their operators are included. The smallest builds
also need the model in ORT's own format.

| Download with brotli     |  Runtime |   Model |   Total |
| ------------------------ | -------: | ------: | ------: |
| Today                    |  2.45 MB | 2.09 MB | 4.54 MB |
| `w8`                     |  2.45 MB | 1.08 MB | 3.53 MB |
| `w4-w8`                  |  2.45 MB | 0.81 MB | 3.26 MB |
| `w8` and reduced runtime | ~1.05 MB | 1.08 MB | ~2.1 MB |

A server that does not compress sends the raw files. Then the runtime's 14.8 MB
hide any saving in the model, and turning on compression helps most.

## Recommendation

1. **Train first, then make it smaller.** The next training should improve white
   pages on white sheets, by more than small weights cost there. Until then the
   model stays in 16 bits.
2. **Then make both `w8` and `w4-w8` from the new model** and score them on
   SmartDoc next to the 16 bit file. Take the mix if it holds up again: it is
   61 % smaller than today, `w8` 48 %. Its choice of layers belongs to one
   training run and has to be made again. It needs opset 21, so other programs
   that load the file may need a newer ONNX Runtime. `w8` needs neither and is
   the safe choice, for 0.27 MB more.
3. Do not compute in 8 bits now. Measure the variant with 18 layers in the
   device lab first. It is worth it only if phones gain clearly more than 12 %.
4. Look at a reduced runtime as separate work if the download matters more.

## Not tested

- Real photographs other than SmartDoc, which has only five backgrounds.
- Any phone, any ARM processor, more than one thread, memory and battery.
- WebGPU, relaxed SIMD and a reduced runtime.
- `MatMulNBits` in place of 1 x 1 layers, and rounding that is optimised layer by
  layer (AdaRound).
- Training with rounding in the loop, at that time; see the note at the top. It
  needs what was not on this machine: the checkpoint, the training data and an NVIDIA GPU with 24 GB. A full training
  takes about five hours there. Fine-tuning should take a fraction of that, but
  nobody measured it. It could make 4 bit weights usable. For fast integer
  computing it should also replace `HardSwish` by `Relu`, and depthwise layers
  would stay slow.

## Repeat it

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm exec playwright install chromium-headless-shell webkit
python3 -m venv /tmp/precision/venv
/tmp/precision/venv/bin/pip install onnx==1.24.0 onnxruntime==1.32.0 numpy brotli sympy
cd docs/research/model-precision
node scenes.mjs /tmp/precision                              # half a minute, 1.5 GB
/tmp/precision/venv/bin/python variants.py /tmp/precision   # four minutes
node quality.mjs /tmp/precision                             # four minutes
/tmp/precision/venv/bin/python score.py /tmp/precision
node speed.mjs /tmp/precision chromium 150 fp16 w8 w4-w8 q8-percentile-75-small
/tmp/precision/venv/bin/python kernels.py /tmp/precision
node profile.mjs /tmp/precision fp16 w8 w8-dequantize q8-percentile

# SmartDoc: 1 GB from the address in training/src/stillscan_training/fetch.py, unpacked to /tmp/smartdoc
/tmp/precision/venv/bin/pip install opencv-python-headless shapely
/tmp/precision/venv/bin/python -I smartdoc.py ../../../training/src /tmp/smartdoc \
  /tmp/precision/models /tmp/precision/smartdoc.json fp16 w8 w4-w8 q8-percentile-75-small w4
/tmp/precision/venv/bin/python -I smartdoc-summary.py /tmp/precision/smartdoc.json
```

"18 layers in 8 bits" is `q8-percentile-75-small`, "26 layers" is
`q8-percentile-partly`, and "everything" is `q8-percentile`.
