# Pilot: does training from random weights work?

**Yes. Recommendation: continue, with changes to the data before the full run.** After 65 minutes on one
GPU, a network that started from random weights and saw only rendered pages finds the page in all frames of
four of the five SmartDoc backgrounds. On the fifth, a page on a pile of other white sheets, it mostly
fails. It does not replace DocAligner yet, and nothing here was tested on our own photos or on a phone.

## Results

"Good" means an overlap with the true page (IoU) above 0.9. A page that is not found counts as 0. The corner
error is the mean over found pages, in pixels of the 256 x 256 network input.

| Test set                                         | Images | Measure      | Pilot  | Follow-up | DocAligner lcnet100 |
| ------------------------------------------------ | ------ | ------------ | ------ | --------- | ------------------- |
| SmartDoc, all frames                             | 24,889 | good         | 92.2%  | 96.0% (a) | 99.9% (b)           |
|                                                  |        | corner error | 1.02   | 0.88      | 0.41                |
| SmartDoc, backgrounds 1 to 4                     | 22,312 | good         | 100.0% | 99.7% (a) | 99.9% (b)           |
| SmartDoc, background 5 (page on a pile)          | 2,577  | good         | 24.8%  | 64.2% (a) | 100.0% (b)          |
| Rendered, unseen surfaces, layouts and fonts     | 2,658  | good         | 96.5%  | 93.0%     | 65.7% (c)           |
|                                                  |        | corner error | 0.92   | 1.25      | 2.31                |
| Rendered, page on a pile, things lying across it | 992    | good         | 30.2%  | 68.7%     | 11.7% (c)           |
| Rendered, no page in the picture                 | 2,000  | false alarms | 0.9%   | 0.6%      | 6.5% (c)            |

- **(a) No longer an untouched test.** The follow-up's new scenes were designed after looking at the pilot's
  failures on SmartDoc. Only the pilot's column is a clean result.
- **(b) Flattering.** DocAligner was trained on SmartDoc.
- **(c) Unfair to DocAligner.** These scenes come from the same renderer as our training data, and many are
  harsher than what a user would scan. They do not show that our model is better. DocAligner also has no
  "page present" output.

How the numbers came about:

- SmartDoc's 24,889 frames come from only 150 videos, 30 documents and 5 backgrounds, recorded with one
  tablet. Four of five backgrounds solved says more than the percentage.
- SmartDoc was scored for the first time after the pilot had finished, and was never used for training or
  for choosing a checkpoint. The first look also gave 92.2%.
- After that first look the decoder was changed twice, because of failures on rendered scenes: when two maps
  pick the same corner, it now pools all peaks. This left the pilot's good share on SmartDoc unchanged.
- Shrinking frames without averaging, as DocAligner's own code does, changes little: pilot 92.2%,
  follow-up 96.7%, DocAligner 99.9%.
- DocAligner was scored with BGR and RGB input. The table shows BGR, which was slightly better.

## The two runs

|                 | Pilot                                      | Follow-up                                    |
| --------------- | ------------------------------------------ | -------------------------------------------- |
| Starts from     | random weights                             | the pilot's weights                          |
| Steps, batch    | 40,000 x 128                               | 16,000 x 128                                 |
| Rendered scenes | about 1.7 million, each used about 3 times | about 0.7 million                            |
| Time on the GPU | 65 minutes                                 | 32 minutes                                   |
| New in the data |                                            | piles of similar sheets, cables, pens across |

With two smoke tests, training took about 1.8 GPU hours. After 4,000 steps the pilot already had 90.6% good
pages on its watch set; the last 4,000 steps brought nothing.

The follow-up asked whether the gap is a matter of data. Mostly, but not only: piles improved a lot, plain
scenes got a little worse, and a third of the piles still fail. A short run on top of finished weights is not
enough; the scenes belong into a full run from the start.

## The model

| File (`training/runs/pilot/`, not in git) | Size   | Against the checkpoint, on 200 scenes                     |
| ----------------------------------------- | ------ | --------------------------------------------------------- |
| `page-detector-256-fp32.onnx`             | 4.7 MB | no measurable corner shift                                |
| `page-detector-256-fp16.onnx`             | 2.4 MB | corners shift by at most 0.02 pixels, no decision changed |

One run takes 4 ms on one desktop CPU thread; DocAligner's fp32 file takes 22 ms in the same test. Phones
and the browser's WASM runtime were not measured. The [README](../README.md#using-the-model) describes
inputs, outputs and decoding.

## Where it works and where it fails

Orange is our model, blue is DocAligner. All pages are fictional.

![Rendered scenes that the pilot solves](pilot/synthetic-good.jpg)

![Rendered scenes that the pilot misses](pilot/synthetic-failures.jpg)

The misses are mostly very dark, noisy pictures (many of them beyond what a person could label), small and
blurred pages, and pages turned by about 45 degrees.

![Page on a pile, misses of the follow-up](pilot/stacks-failures.jpg)

On piles, the model chooses the wrong sheet's corner, or a frame printed on the page instead of the
paper's edge.

![False alarms of the pilot](pilot/synthetic-false-alarms.jpg)

Nearly all false alarms are plain rectangles, which a page can look like too.

The SmartDoc failures are not shown here, because the photographed pages belong to their authors. They are in
`training/runs/pilot/pictures/`.

## Recommendation for the full run

1. **Take the first 200 photos** with the [photo guide](../docs/photo-guide.md). This matters most: no test
   set we have resembles a current phone, and SmartDoc is used up as an untouched test.
2. **Train again from random weights** with piles and crossings from the start, more pages with printed
   frames, fewer pictures that are too dark to see. Expect about 5 to 6 GPU hours for 200,000 steps, at the
   pilot's speed.
3. **Decide then whether SmartDoc joins the training.** It would probably close the gap on background 5, but
   then it can no longer serve as a test. Its licence allows it with attribution; its licence file adds that
   the photographed pages remain their authors' property, which is worth a legal look before we publish.
4. **Tune with real photos last**, once there are enough scenes for a separate test set.

**Blender does not look necessary.** The renderer composites about 700 scenes per second on the GPU, and what
failed was missing content, not missing realism. Look at this again if our own photos show failures with
strongly curled paper or real shadows, which the flat renderer only imitates.

**Stop or change course** if a full run stays clearly behind DocAligner on our own photos.

## Data and licences

| Source                     | Used for            | Licence    | Amount                            |
| -------------------------- | ------------------- | ---------- | --------------------------------- |
| Our generated documents    | training, own tests | MIT        | 5,000 pages, 600 held out         |
| Poly Haven textures        | training, own tests | CC0        | 574 surfaces, 113 held out        |
| Poly Haven environments    | training, own tests | CC0        | 358 environments, 67 held out     |
| ambientCG materials        | training, own tests | CC0        | 170 surfaces, 28 held out         |
| Google Fonts (`ofl/` only) | training, own tests | OFL 1.1    | 39 families, 6 of them held out   |
| SmartDoc 2015 challenge 1  | testing only        | CC BY 4.0  | 24,889 frames                     |
| DocAligner lcnet100        | comparison only     | Apache 2.0 | not used for training in any form |

SmartDoc: Jean-Christophe Burie, Joseph Chazalon, Mickaël Coustaty, Sébastien Eskenazi, Muhammad Muzzamil
Luqman, Maroua Mehri, Nibal Nayef, Jean-Marc Ogier, Sophea Prum and Marçal Rusinol: "ICDAR2015 Competition on
Smartphone Document Capture and OCR (SmartDoc)", ICDAR 2015.

No ImageNet weights, and nothing from DocAligner, went into the model. The full list with links is in
`sources.toml`, every single file in `assets.lock.jsonl`.
