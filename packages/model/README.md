# @syncrea/stillscan-model

The page detection model of [@syncrea/stillscan](https://www.npmjs.com/package/@syncrea/stillscan). It finds the four corners of a page in a picture, and says whether there is a page at all. The stillscan project trained it itself, from random weights.

**Status:** an early version. Names may still change before 1.0.

## Use

```ts
import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

const scanner = createScanner({ model: pageDetector() });
```

`pageDetector()` describes the model and loads nothing. Its address is written as `new URL('./page-detector-256.onnx', import.meta.url)`, which many bundlers recognise and then copy the file. If yours does not, host the file yourself and say where it is:

```sh
cp node_modules/@syncrea/stillscan-model/dist/page-detector-256.onnx public/
```

```ts
const model = pageDetector({ url: '/page-detector-256.onnx' });
```

Up to 0.1.6 the file was called `page-detector-256-fp16.onnx`. If your app hosts it, copy the new one and change the address.

Outside of stillscan the file needs ONNX Runtime 1.23.2 or later: older versions cannot read weights in 4 bits. stillscan brings its own runtime.

The file can also be imported as `@syncrea/stillscan-model/page-detector-256.onnx`. The model is requested from that address only.

For Python and other languages, the same file is on Hugging Face with an example: [syncrea/stillscan-page-detector](https://huggingface.co/syncrea/stillscan-page-detector). The scanner loads nothing from there.

## Where the weights come from

|          |                                                                                                                                                                                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File     | `page-detector-256.onnx`, 1.0 MB (953,950 bytes). Half of the weights have 4 bits, the others 8                                                                                                                                                                                                                                    |
|          | SHA-256 `a804b64fe0eccb372a8717876adb087aded8f4242c16d5471958b3250aeb4403`                                                                                                                                                                                                                                                         |
| Training | [`full.toml`](https://github.com/syncrea/stillscan/blob/main/training/configs/full.toml), then [`contrast.toml`](https://github.com/syncrea/stillscan/blob/main/training/configs/contrast.toml), then [`balanced.toml`](https://github.com/syncrea/stillscan/blob/main/training/configs/balanced.toml) from the average of the two |
| Code     | Commit `04dde0e` of this repository, folder `training/`                                                                                                                                                                                                                                                                            |
| Report   | [`training/reports/balanced.md`](https://github.com/syncrea/stillscan/blob/main/training/reports/balanced.md), with all numbers and what got worse                                                                                                                                                                                 |

Training again with the same settings gives a model that is equally good, but not the same bytes, because some GPU operations are not deterministic.

## What it was trained on

Only on pictures that the project rendered: fictional documents on photographed surfaces, in photographed light.

| Source                                                                | Used for                                                    | Licence |
| --------------------------------------------------------------------- | ----------------------------------------------------------- | ------- |
| This project's own fictional documents                                | The pages                                                   | MIT     |
| [Poly Haven](https://polyhaven.com) textures and HDRIs                | Surfaces, surroundings and light, and pictures on the pages | CC0 1.0 |
| [ambientCG](https://ambientcg.com) materials                          | Surfaces, and pictures on the pages                         | CC0 1.0 |
| [Google Fonts](https://github.com/google/fonts), families under `ofl` | Text on the pages; the fonts are rendered, not passed on    | OFL 1.1 |

Thank you to Poly Haven and its authors, to ambientCG (Lennart Demes), and to the designers of the fonts. [`training/sources.toml`](https://github.com/syncrea/stillscan/blob/main/training/sources.toml) lists the sources, and `assets.lock.jsonl` next to it every file with its author.

Not used for training: the SmartDoc data set, the DocAligner model and its predictions, or photographs of real documents. SmartDoc and DocAligner only served to measure the result. What SmartDoc and 37 photos by the project's owner showed about earlier versions did decide which kinds of scenes were rendered for this one.

## Licence

MIT, for the code and the weights ([LICENSE](LICENSE)).

## Known limits

- **No photograph of a page was in the training.** On SmartDoc, a public set of video frames, it finds 97.9 % of the pages with an overlap above 0.9. [DocAligner](https://github.com/DocsaidLab/DocAligner) finds 99.9 %, but was trained on SmartDoc.
- **Pages on a pile of white sheets:** 80.7 % on SmartDoc, where DocAligner finds all. It may take a corner of the sheet below.
- **Narrow coloured bars along an edge** are sometimes taken for the desk, and are then cut off. On rendered pages with a bar of 3 to 8 % of the page's height on a desk of nearly the same colour, that happened in 52.2 % (DocAligner: 74.5 %). In the SDK's own benchmark it was 60 of 102 pages with a bar of 3 %.

If piles matter most to you, look at [`@syncrea/stillscan-model-docaligner`](https://www.npmjs.com/package/@syncrea/stillscan-model-docaligner), the alternative.
