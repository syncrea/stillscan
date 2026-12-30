# @syncrea/stillscan-model-docaligner

Page detection model for [@syncrea/stillscan](https://www.npmjs.com/package/@syncrea/stillscan): LCNet100 from [DocAligner](https://github.com/DocsaidLab/DocAligner).

**Status:** an early version. Names may still change before 1.0. It is the alternative to stillscan's own model, [`@syncrea/stillscan-model`](https://www.npmjs.com/package/@syncrea/stillscan-model).

## Use

```ts
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const model = docaligner();
```

`docaligner()` describes the model and loads nothing. Its address is written as `new URL('./lcnet100-256-fp16.onnx', import.meta.url)`, which many bundlers recognise and then copy the file. If yours does not, host the file yourself and say where it is:

```sh
cp node_modules/@syncrea/stillscan-model-docaligner/dist/lcnet100-256-fp16.onnx public/
```

```ts
const model = docaligner({ url: '/lcnet100-256-fp16.onnx' });
```

The file can also be imported as `@syncrea/stillscan-model-docaligner/lcnet100-256-fp16.onnx`. The model is requested from that address only.

## When to choose it

Take it if your users mostly scan pages that lie on a pile of similar sheets: in the public SmartDoc frames it finds all of those, where stillscan's own model finds 80.7 %. SmartDoc was part of its training, though. For anything else we suggest the own model: it runs 2.4 times as fast in Chromium on a desktop, is more often right about bars along a page's edge in rendered scenes, and its training data is known.

## Where the weights come from

|          |                                                                                                                                                      |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Original | [`lcnet100_h_e_bifpn_256_fp32.onnx`](https://github.com/DocsaidLab/DocAligner/releases/tag/1.1.1) from DocAligner's release 1.1.1, 4.8 MB            |
|          | SHA-256 `f4117b786e3a18470f3865c93f3c2bd69d9b998edd60f385574a5c665e79594e`                                                                           |
| Shipped  | `lcnet100-256-fp16.onnx`, 2.4 MB                                                                                                                     |
|          | SHA-256 `f9839aaaca1111f513073760261bbcae56a7982168c4b3d4bb65924229ebe897`                                                                           |
| Change   | The weights are stored as float16 and converted back while loading. Made with [`scripts/to-float16.py`](scripts/to-float16.py); nothing is retrained |

## Licence

The code is under MIT ([LICENSE](LICENSE)). The model is under the Apache License 2.0 ([LICENSE-DocAligner](LICENSE-DocAligner)), as DocAligner publishes it.

## What it was trained on

DocAligner's [documentation](https://docsaid.org/en/docs/docaligner/dataset) names these sources:

- SmartDoc 2015 (challenge 1), MIDV-500, MIDV-2019, MIDV-2020 and CORD v0
- pictures of documents and certificates "found online", placed on an indoor data set and on some of the sets above

It does not say which pictures were found online, which indoor data set was used, or under what terms. Whether that affects your use of the weights is for you to judge. stillscan's own model is not built on them.
