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

Finds the four corners of a page in a picture, and says whether there is a page at all. Small enough for a browser on a phone: 1 MB, 256 x 256 input.

It is the default model of [stillscan](https://github.com/syncrea/stillscan), a document scanner for the browser that keeps every picture on the device. The project trained it from random weights, only on pictures it rendered itself. Try the scanner at [stillscan.syncrea.ch](https://stillscan.syncrea.ch).

**Status:** an early version, the same file as in the latest [`@syncrea/stillscan-model`](https://www.npmjs.com/package/@syncrea/stillscan-model) on npm.

## Use in Python

```sh
pip install "onnxruntime>=1.23.2" numpy pillow huggingface_hub
hf download syncrea/stillscan-page-detector page_detector.py example.jpg --local-dir .
python page_detector.py example.jpg
```

```json
{
  "corners": [
    [249.8, 88.0],
    [1442.1, 285.5],
    [1150.3, 1709.9],
    [162.4, 1688.4]
  ],
  "confidence": 0.924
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

All of them are `float32`. Half of the weights are stored in 4 bits and the others in 8. They become `float32` when the file is loaded.

The model does not return finished corners. To get good ones, do what [`page_detector.py`](page_detector.py) does:

1. **Add room around the picture,** 15 % of its long side, by continuing the pixels at its edges. This matters most: in the scanner's own test with 200 simulated photos and the first version of this model it raised the share of good pages from 82 % to 99.5 %.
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
| SmartDoc, real video frames                     | 24,889   | 97.9 %     | **99.9 %** |
| of these, pages on a pile of white sheets       | 2,577    | 80.7 %     | **100 %**  |
| Simulated scenes from another renderer          | 400      | **100 %**  | 98.8 %     |
| Time per run in Chromium on a desktop, 1 thread |          | **22 ms**  | 52 ms      |

- DocAligner was trained on SmartDoc, so its numbers there say little about new photos. This model never trained on SmartDoc, but what SmartDoc showed about earlier versions decided which scenes were rendered for this one.
- These numbers were measured without the added room.
- The [full report](https://github.com/syncrea/stillscan/blob/main/training/reports/balanced.md) has all tests, and says what got worse than in the version before.

## Known limits

- **No photograph of a page was in the training.**
- **Pages on a pile of white sheets:** it may take a corner of the sheet below.
- **Narrow coloured bars along an edge** are sometimes taken for the desk and cut off. On rendered pages with a bar of 3 to 8 % of the page's height, on a desk of nearly the same colour, that happened in 52.2 % (DocAligner: 74.5 %).
- **Bright pages that nearly fill the picture** can be missed.
- **One page at most.** It has one map per corner, so it is not made for pictures with several pages.

## Training

Fictional documents on photographed surfaces, in photographed light, rendered while training: 300,000 steps in three runs with 128 pictures each, about ten hours on one RTX 5090. The network computed with its small weights during the last run.

| Source                                                                | Used for                                                    | Licence |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | ------- |
| The project's own fictional documents                                 | The pages                                                   | MIT     |
| [Poly Haven](https://polyhaven.com) textures and HDRIs                | Surfaces, surroundings and light, and pictures on the pages | CC0 1.0 |
| [ambientCG](https://ambientcg.com) materials                          | Surfaces, and pictures on the pages                         | CC0 1.0 |
| [Google Fonts](https://github.com/google/fonts), families under `ofl` | Text on the pages; the fonts are rendered, not passed on    | OFL 1.1 |

Thank you to Poly Haven and its authors, to ambientCG (Lennart Demes), and to the designers of the fonts. No real documents, no SmartDoc and nothing from DocAligner went into the training.

Everything to repeat it is in [`training/`](https://github.com/syncrea/stillscan/tree/main/training): the code (this model: commit `04dde0e`), the [settings of the three runs](https://github.com/syncrea/stillscan/tree/main/training/configs) (`full`, `contrast`, `balanced`), and the list of every source file with its author.

SHA-256 of `page-detector-256.onnx`: `a804b64fe0eccb372a8717876adb087aded8f4242c16d5471958b3250aeb4403`

## Licence

MIT, for the weights and the code, © 2026 syncrea.
