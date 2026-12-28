# Full run: is our own model good enough for the scanner?

**Good enough to try, not yet to replace DocAligner.** It beats DocAligner on simulated scenes, including the bars
and close crops that DocAligner gets wrong, and runs 2.4 times as fast. On SmartDoc, our only test with real
photographs, it stays behind, mainly for pages on a pile. Recommendation: offer it in the scanner as an option now,
and make it the default only after it has matched DocAligner on the owner's photos.

The network started from random weights and learned for 160,000 steps from rendered scenes only. SmartDoc and
DocAligner took no part in the training.

## Real photographs: SmartDoc

"Good" means an overlap with the true page (IoU) above 0.9. A page that is not found counts as 0.

| SmartDoc frames, share of good pages | Frames | Pilot  | Follow-up | Full run  | DocAligner |
| ------------------------------------ | ------ | ------ | --------- | --------- | ---------- |
| Background 1                         | 6,180  | 100.0% | 99.6%     | 100.0%    | 100.0%     |
| Background 2                         | 6,011  | 100.0% | 99.8%     | 99.7%     | 99.8%      |
| Background 3                         | 5,952  | 100.0% | 99.3%     | 99.2%     | 100.0%     |
| Background 4                         | 4,169  | 100.0% | 100.0%    | 100.0%    | 100.0%     |
| Background 5, page on a pile         | 2,577  | 24.8%  | 64.2%     | 82.9%     | 100.0%     |
| All                                  | 24,889 | 92.2%  | 96.0%     | **98.0%** | **99.9%**  |
| All, mean corner error in pixels     |        | 1.02   | 0.88      | 0.75      | 0.41       |

Read this table with care:

- **DocAligner was trained on SmartDoc.** Its numbers here say little about new photos.
- **SmartDoc is no longer an untouched test for us either.** The piles and crossings were added because of the
  pilot's failures on background 5. Only the pilot's column is clean.
- The frames come from 150 videos with 30 documents, 5 backgrounds and one tablet.
- Backgrounds 2 and 3 lost a little against the pilot. In the failures that were looked at, the model took a
  frame printed on the page for the page's edge.

## Scenes from the SDK's own tests

The SDK's tests draw simulated scenes with a different renderer than our training. Neither model has seen
their like, which makes this the fairest comparison we have, although an easy one. Both models ran through the
SDK's detection in Chromium.

| 400 pages, 134 scenes without a page | Full run | DocAligner |
| ------------------------------------ | -------- | ---------- |
| Good pages                           | 100.0%   | 98.8%      |
| Median IoU                           | 0.993    | 0.982      |
| False alarms                         | 0        | 1          |

## Our own rendered scenes

These come from the renderer that made the training data, with surfaces, layouts and fonts that were held back.
**That favours our models.** Use the numbers to compare our runs with each other. For DocAligner they only show
which kinds of scenes it finds hard.

| Share of good pages                     | Scenes | Pilot | Follow-up | Full run  | DocAligner |
| --------------------------------------- | ------ | ----- | --------- | --------- | ---------- |
| Mixed scenes                            | 2,658  | 96.5% | 93.0%     | **96.8%** | 65.7%      |
| Page on a pile, things lying across it  | 992    | 30.2% | 68.7%     | **78.5%** | 11.7%      |
| Dark or coloured bar along any edge     | 990    | 82.0% | 70.1%     | **94.8%** | 34.1%      |
| Close crop, 1.5 to 10% around the page  | 988    | 96.9% | 89.2%     | **98.3%** | 65.0%      |
| Turned by about 45 degrees              | 997    | 90.9% | 88.0%     | **94.3%** | 54.5%      |
| Printed frame near the edge             | 992    | 93.1% | 72.3%     | **97.6%** | 65.1%      |
| No page: false alarms (lower is better) | 2,000  | 0.9%  | 0.6%      | **0.6%**  | 6.5%       |

Piles and crossings were measured together, not separately.

## Is the bar along the top edge solved?

**Wide bars: nearly. Narrow bars: no.** IoU hides this fault, because a page without its narrow bar still
overlaps by more than 0.9. So this test asks directly whether the found top edge lies at the bar instead of the
paper's edge. In each of the 991 scenes, a bar runs along the top edge and the desk has nearly the same colour,
which is the hardest form of the problem.

| Bar taken for the desk               | Pilot | Follow-up | Full run  | DocAligner |
| ------------------------------------ | ----- | --------- | --------- | ---------- |
| All scenes                           | 42.9% | 52.2%     | **17.6%** | 63.3%      |
| Bar of 8 to 22% of the page's height | 29.7% | 40.0%     | **5.4%**  | 59.0%      |
| Bar of 3 to 8% of the page's height  | 77.4% | 83.9%     | **49.3%** | 74.5%      |
| Among the pages that were found      | 43.4% | 53.3%     | **17.7%** | 83.7%      |
| Page found at all                    | 98.9% | 97.9%     | 99.2%     | 75.6%      |

Orange is the full run, blue is DocAligner. All pages are fictional.

![Pages with a bar along the top edge](full/top-bands.jpg)

A narrow bar on a desk of the same colour is only a few pixels high in the 256 x 256 input. The SDK's step that
moves corners onto the paper's edges looks at the full picture, but only 1.2% of the picture's long side around
the found edge, so it should rarely repair this (not measured).

## Speed and size in the browser

ONNX Runtime Web, WASM, one thread, headless Chromium on a fast desktop. The models took turns, 200 runs each.
This is the model alone, without shrinking the picture and decoding.

| fp16 file            | Full run | DocAligner lcnet100 |
| -------------------- | -------- | ------------------- |
| Size                 | 2.40 MB  | 2.45 MB             |
| Time per run, median | 26 ms    | 62 ms               |

**No phone was measured.** The ratio may differ there. The fp32 file (4.7 MB) is not faster.

## Using it in the SDK

`browser/model-definition.mjs` is a working `ModelDefinition`. The SDK's detection needs no change:

- **Page probability:** already supported as `presence`. On 700 test pictures, the SDK found a page in exactly
  the same ones as the Python reference.
- **Corners:** the median difference to the reference is 0.16 pixels of the network's input. In single
  pictures it is large, because the SDK takes the largest area of a heatmap and the reference the highest point.
  Against the true corners both do equally well: 446 and 447 of 558 pages have every corner within 4 pixels.
- **Two heatmaps on the same corner:** the reference then pools the peaks of all four maps. This was needed for
  only 1 of 93 pages turned by 45 degrees, and the SDK found that page too. The rule is optional.
- **fp16 and fp32** agree: on 200 scenes, corners moved by at most 0.04 pixels and one borderline page changed
  between found and not found.

## Where it still fails

![Piles, misses of the full run](full/stacks-failures.jpg)

![Mixed scenes, misses of the full run](full/synthetic-failures.jpg)

- On piles it takes a corner of the sheet below, or finds nothing.
- Narrow bars, see above.
- In mixed scenes, most misses are pages that a person can hardly see either.

The SmartDoc failures are not shown, because the photographed pages belong to others. They are in
`training/runs/full/pictures/`.

## Recommendation

1. **Now: an option, not the default.** Two reasons speak for trying it in the scanner: DocAligner's known faults
   (bars, close crops, false alarms) are clearly smaller, and it is faster. One speaks against the default: no
   current phone's picture was ever tested.
2. **Next: the owner's photos.** About 200, as the [photo guide](../docs/photo-guide.md) describes, with piles and
   pages with coloured bars among them. If our model matches DocAligner there, it becomes the default.
3. **Then one more training step, decided by those photos.** Candidates are more narrow bars and piles, and
   tuning with photos that are not in the test set. More steps on the same data are not worth it: the last 30,000
   raised the share of good pages in the watch set from 95.4% to 95.7%.
4. **SmartDoc in the training** remains the owner's decision. It would cost us the only public test with real
   photographs.

## The run

- `configs/full.toml`, 160,000 steps of 128 pictures, about 6.8 million rendered scenes, 303 minutes on one
  RTX 5090, without interruption. Settings were not changed along the way, and the last checkpoint was taken.
- New in the data: piles and crossings from the start, printed frames, bars, close crops, more pages turned by
  45 degrees, fewer pictures that are too dark. Sources and licences are the same as in the [pilot](pilot.md).
- Files, not in git: `training/runs/full/`. The commands to repeat, stop and resume are in the
  [README](../README.md).
