# Training the page detector

Trains stillscan's own model that finds the four corners of a page. It starts from random weights and
uses only material we may use: pages this project draws, CC0 surfaces and environments, fonts under the
Open Font License. This folder is a Python project of its own and not part of the pnpm workspace.

The model of the balanced run ships as [`packages/model`](../packages/model/README.md).

Results: [reports/balanced.md](reports/balanced.md) and, before it, [reports/full.md](reports/full.md) and [reports/pilot.md](reports/pilot.md). Taking photos: [docs/photo-guide.md](docs/photo-guide.md).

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

The runs build on each other. The default is the pilot; for the others pass their config and folder, for example
`--config configs/full.toml --run runs/full`, to `train`, `export` and `report`:

- `configs/pilot.toml`: from random weights, about an hour.
- `configs/follow-up.toml`: goes on from the pilot's weights, half an hour.
- `configs/full.toml`: from random weights with all kinds of scenes, about five hours.
- `configs/contrast.toml`: goes on from the full run, with black and white desks and sheets, three and a half hours.
- `configs/balanced.toml`: goes on from the average of the full and the contrast run, an hour and a half. **This one
  ships.** The report has [all commands in order](reports/balanced.md#repeat-it).
- `configs/contrast-w4-w8.toml` and `contrast-w4-large.toml`: experiments with small weights, half an hour each.

A config holds every setting, and all random choices derive from its `seed`. The assets, the
documents and the scenes come out the same each time. The trained weights only nearly so, because some GPU
operations are not deterministic.

### Stopping and resuming

A run can be stopped at any time to free the graphics card. In the `training` folder:

```sh
# Stop: saves a checkpoint first and is gone after a few seconds.
pkill -TERM -f "[s]tillscan-training train"

# Go on where it stopped, in the background.
nohup setsid uv run stillscan-training train --config configs/full.toml --run runs/full --resume >> runs/full.log 2>&1 &

# Watch it.
tail -f runs/full.log
```

A checkpoint is also written every 2,000 steps, so a crash or a power cut costs at most a few minutes. The
scenes in memory are drawn anew after a resume, so a run that was interrupted ends equally well, but not with
identical weights.

### Small files

`uv run stillscan-training quantize --run runs/x`, after `export`, writes files with weights in 8 bits (`w8`), 4 and
8 bits (`w4-w8`) and 4 bits in all large layers (`w4-large`). A config with `[quantization]` computes with rounded
weights while it trains, which costs less quality, and then only that kind is written.

### Comparing models

```sh
uv run stillscan-training compare old=a.onnx new=b.onnx --to runs/compare/x.json   # 6 to 12 minutes
uv run stillscan-training band-report old=a.onnx new=b.onnx --to runs/bands        # the bar along the top edge
```

`compare` scores any files on all rendered test scenes, on SmartDoc, on SmartDoc with black surroundings, and on how
often the outline jumps when the picture moves a little. `--no-docaligner` makes it faster. It keeps the processor
busy, so do not run it next to a training.

### In a browser

```sh
uv run stillscan-training browser-cases --run runs/full
node browser/run.mjs runs/full      # needs `pnpm install` at the root; add `100 w4-w8` for the small file
```

This runs the exported files with ONNX Runtime Web in headless Chromium, through the SDK's own detection code,
and compares the corners with Python's. `browser/model-definition.mjs` is the `ModelDefinition` it uses.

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
- Inputs and outputs are fp32 in all files. The small ones only store their weights in fewer bits.
