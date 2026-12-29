---
license: mit
library_name: onnx
pipeline_tag: keypoint-detection
tags:
  - onnx
  - document-scanner
  - document-detection
  - page-detection
  - corner-detection
---

# stillscan page detector

Finds the four corners of a page in a picture, and says whether there is a page at all. Small enough for a browser on a phone: 2.4 MB, 256 x 256 input.

It is the default model of [stillscan](https://github.com/syncrea/stillscan), a document scanner for the browser that keeps every picture on the device. The project trained it from random weights, only on pictures it rendered itself. Try the scanner at [stillscan.syncrea.ch](https://stillscan.syncrea.ch).

**Status:** an early version, the same file as in [`@syncrea/stillscan-model`](https://www.npmjs.com/package/@syncrea/stillscan-model) 0.1.0 on npm.

## Use in Python

```sh
pip install onnxruntime numpy pillow huggingface_hub
hf download syncrea/stillscan-page-detector page_detector.py example.jpg --local-dir .
python page_detector.py example.jpg
```

```json
{
  "corners": [
    [249.3, 85.4],
    [1443.8, 284.4],
    [1149.7, 1711.8],
    [162.6, 1689.3]
  ],
  "confidence": 0.92
}
```

Or from your own code, with [`page_detector.py`](page_detector.py) next to it:

```python
from PIL import Image, ImageOps
from page_detector import find_page, load

session = load()
photo = ImageOps.exif_transpose(Image.open("example.jpg"))
page = find_page(session, photo)  # None if there is no page
if page:
    print(page.corners, page.confidence)
```

The corners are pixels of the picture, clockwise from the top left. "Top left" is meant in the picture: the model does not tell which way the text runs.

## Use in the browser

```sh
npm install @syncrea/stillscan @syncrea/stillscan-model
```

```ts
import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

const scanner = createScanner({ model: pageDetector() });
```

The npm package brings the model along. Nothing is loaded from Hugging Face.

## Input and output

|        | Name       | Shape             | Meaning                                                                    |
| ------ | ---------- | ----------------- | -------------------------------------------------------------------------- |
| Input  | `image`    | 1 x 3 x 256 x 256 | RGB, 0 to 1, no further normalisation                                      |
| Output | `heatmaps` | 1 x 4 x 128 x 128 | 0 to 1, one map per corner: top left, top right, bottom right, bottom left |
| Output | `page`     | 1 x 1             | 0 to 1, how likely a page is in the picture                                |

All of them are `float32`. The file stores its weights in half precision.

The model does not return finished corners. To get good ones, do what [`page_detector.py`](page_detector.py) does:

1. **Add room around the picture,** 15 % of its long side, by continuing the pixels at its edges. This matters most: in the scanner's own test with 200 simulated photos it raised the share of good pages from 82 % to 99.5 %.
2. **Stretch it to 256 x 256,** ignoring the proportions, and average the pixels while shrinking.
3. **There is a page** when `page` is at least 0.5 and every map has a value of at least 0.3.
4. **A corner** is the centre of the largest connected area above 0.3 in its map, weighted by the values. Heatmap pixel `i` covers the position `(i + 0.5) / 128`.
5. Take the added room off again.

On 180 simulated pictures of at most 640 pixels, `page_detector.py` gives exactly the corners of the scanner. Larger pictures are first made smaller in a slightly different way: on 60 of them both found the same 27 pages, half of them within 0.04 % of the picture's long side. One page that was cut off by the edge got a wrong corner in Python only.

The scanner then moves the corners onto the paper's edges in the full picture. `page_detector.py` leaves that step out, so its corners are less precise than the scanner's.

## How good it is

"Good" means an overlap (IoU) with the true page above 0.9. [DocAligner](https://github.com/DocsaidLab/DocAligner) (lcnet100) is an open model for the same task.

| Test                                            | Pictures | This model | DocAligner |
| ----------------------------------------------- | -------- | ---------- | ---------- |
| SmartDoc, real video frames                     | 24,889   | 98.0 %     | **99.9 %** |
| of these, pages on a pile of white sheets       | 2,577    | 82.9 %     | **100 %**  |
| Simulated scenes from another renderer          | 400      | **100 %**  | 98.8 %     |
| Time per run in Chromium on a desktop, 1 thread |          | **26 ms**  | 62 ms      |

- DocAligner was trained on SmartDoc, so its numbers there say little about new photos. This model never trained on SmartDoc, but what SmartDoc showed about its first version decided which scenes were rendered for this one.
- These numbers were measured without the added room.
- The [full report](https://github.com/syncrea/stillscan/blob/main/training/reports/full.md) has all tests, with pictures of the failures.

## Known limits

- **No photograph of a page was in the training.**
- **Pages on a pile of white sheets:** it may take a corner of the sheet below.
- **Narrow coloured bars along an edge** are sometimes taken for the desk and cut off. On rendered pages with a bar of 3 to 8 % of the page's height, on a desk of nearly the same colour, that happened in 49.3 % (DocAligner: 74.5 %).
- **Bright pages that nearly fill the picture** can be missed.
- **One page at most.** It has one map per corner, so it is not made for pictures with several pages.

## Training

Fictional documents on photographed surfaces, in photographed light, rendered while training: 160,000 steps with 128 pictures each, about five hours on one RTX 5090.

| Source                                                                | Used for                                                    | Licence |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | ------- |
| The project's own fictional documents                                 | The pages                                                   | MIT     |
| [Poly Haven](https://polyhaven.com) textures and HDRIs                | Surfaces, surroundings and light, and pictures on the pages | CC0 1.0 |
| [ambientCG](https://ambientcg.com) materials                          | Surfaces, and pictures on the pages                         | CC0 1.0 |
| [Google Fonts](https://github.com/google/fonts), families under `ofl` | Text on the pages; the fonts are rendered, not passed on    | OFL 1.1 |

Thank you to Poly Haven and its authors, to ambientCG (Lennart Demes), and to the designers of the fonts. No real documents, no SmartDoc and nothing from DocAligner went into the training.

Everything to repeat it is in [`training/`](https://github.com/syncrea/stillscan/tree/main/training): the code (this model: commit `1ca9ae8`), [`full.toml`](https://github.com/syncrea/stillscan/blob/main/training/configs/full.toml), and the list of every source file with its author.

SHA-256 of `page-detector-256-fp16.onnx`: `49be8a43760087599ee45d87bc7a4995e4ed717fdf3b385310c993367cc7683c`

## Licence

MIT, for the weights and the code, © 2026 syncrea.
