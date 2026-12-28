# Training the page detector

Trains stillscan's own model that finds the four corners of a page. It starts from random weights and
uses only material we may use: pages this project draws, CC0 surfaces and environments, fonts under the
Open Font License. This folder is a Python project of its own and not part of the pnpm workspace.

Results: [reports/pilot.md](reports/pilot.md). Taking photos: [docs/photo-guide.md](docs/photo-guide.md).

## Running it

Needs [uv](https://docs.astral.sh/uv/) and an NVIDIA GPU with 24 GB of memory. Data and runs take about
17 GB and stay in `data/` and `runs/`, both ignored by git.

```sh
uv sync
uv run stillscan-training fetch              # CC0 assets and fonts, as listed in assets.lock.jsonl
uv run stillscan-training build              # draws the documents, packs the assets
uv run stillscan-training train
uv run stillscan-training export             # ONNX in fp32 and fp16, compared with the checkpoint
uv run stillscan-training fetch-evaluation   # SmartDoc and DocAligner, for scoring only
uv run stillscan-training report
uv run pytest
```

Two runs exist: `configs/pilot.toml` (the default) and `configs/follow-up.toml`, which continues from the
pilot's weights: pass `--config configs/follow-up.toml --run runs/follow-up`. A config holds every setting, and all random choices derive from its `seed`. The assets, the
documents and the scenes come out the same each time. The trained weights only nearly so, because some GPU
operations are not deterministic.

## Sources

`sources.toml` lists every source with origin, licence, attribution and permitted use (`train`, `test` or
`compare`). `assets.lock.jsonl` lists every file with its author and checksum. The build stops when a source
or a folder in `data/raw` has no entry, or when its entry does not allow training. SmartDoc is for testing
only in the pilot. DocAligner is only ever scored, never a source of weights, labels or predictions.

To add a source, read its licence on the original page, add the entry, then add its download to `fetch.py`.

## How scenes are made

`documents.py` draws flat pages. `render.py` puts them on a table in perspective, on the GPU while training
runs: curled, torn and folded paper, clutter, fingers, pens, shadows, glare, blur, noise, compression, pages
that are cut off, and scenes without a page. The held-out set uses other surfaces, environments, fonts and
layouts than the training.

## Using the model

For a `ModelDefinition` in the SDK:

|          | Name       | Shape             | Meaning                                                                    |
| -------- | ---------- | ----------------- | -------------------------------------------------------------------------- |
| Input    | `image`    | 1 x 3 x 256 x 256 | RGB (not BGR), 0 to 1, no further normalisation                            |
| Output 1 | `heatmaps` | 1 x 4 x 128 x 128 | 0 to 1, one map per corner: top left, top right, bottom right, bottom left |
| Output 2 | `page`     | 1 x 1             | 0 to 1, probability that a page is in the picture                          |

- Stretch the whole frame to 256 x 256, ignoring its aspect ratio. Averaging while shrinking is best.
- "Top left" is meant in the image, not in the text: the model does not tell which way a page is turned.
- Heatmap pixel `i` covers the position `(i + 0.5) / 128` of the frame's width or height.
- A corner is the centre of mass in the 7 x 7 pixels around the highest value, after subtracting a tenth of
  that value. Below 0.3 the corner is not in the frame. `decode.py` is the reference.
- A page turned by about 45 degrees has two possible top left corners, so two maps may pick the same one. If
  the four corners are not a convex shape with separate corners, pool the peaks of all maps: four separate
  peaks, sorted clockwise, make the page, anything else is no detection.
- A page is found when `page` is at least 0.5 and all four corners are. A high `page` with missing corners
  means that the page is cut off.
- Inputs and outputs are fp32 in both files. The fp16 file only stores and computes in half precision.
