# Balanced run: black backgrounds, and a file of 1 MB

**It replaces the model of the full run.** It finds pages on black sheets, cases and desks, where the old model
outlined the whole black area or jumped back and forth. On other pictures it is about as good, and the file is
0.95 instead of 2.40 MB. Two things got a little worse: pages on piles, and narrow coloured bars.

## What was wrong

- **The training hardly had black backgrounds.** Only 0.7% of the desks were darker than 5% of full brightness.
  Exposure for the average of the picture turned black desks into grey ones.
- **A page never lay on a larger plain dark thing,** so a black sheet or case with a page on it looked like a page.

`render.py` now draws black desks (matt, with a sheen, in folds), white desks, larger sheets and cases with round
corners and seams, exposure for the page, and sheets that lie apart.

## Results

"Good" means an overlap with the true page (IoU) above 0.9. "Before" is the full run in 16 bits, as shipped up to
0.1.6. "Now" is the shipped file with 4 and 8 bit weights.

| Share of good pages                              | Pictures | Before | Now       | DocAligner |
| ------------------------------------------------ | -------- | ------ | --------- | ---------- |
| **Owner's photos** (Pixel 10 Pro XL)             | 37       | 30     | **37**    | –          |
| SmartDoc, all                                    | 24,889   | 98.0%  | 97.9%     | **99.9%**  |
| SmartDoc, without the pile                       | 22,312   | 99.7%  | 99.8%     | **99.9%**  |
| SmartDoc, page on a pile                         | 2,577    | 82.9%  | 80.7%     | **100.0%** |
| SmartDoc, surroundings replaced by a black sheet | 3,112    | 19.0%  | **99.8%** | 72.3%      |
| SmartDoc, surroundings made nearly black         | 3,112    | 99.8%  | 99.9%     | 99.9%      |
| Rendered: page on a black sheet or case          | 1,000    | 74.0%  | **98.6%** | 64.3%      |
| Rendered: black desk                             | 1,000    | 96.9%  | **98.3%** | 85.5%      |
| Rendered: white desk                             | 1,000    | 84.8%  | 85.5%     | 40.9%      |
| Rendered: mixed scenes                           | 2,658    | 96.8%  | 96.8%     | 65.7%      |
| Rendered: pile, things across the page           | 992      | 78.4%  | **75.8%** | 11.7%      |
| Rendered: bar along any edge                     | 990      | 95.0%  | 94.2%     | 34.1%      |
| Rendered: close crop                             | 988      | 98.3%  | 98.0%     | 65.0%      |
| Rendered: turned by about 45 degrees             | 997      | 94.4%  | 93.3%     | 54.5%      |
| Rendered: printed frame near the edge            | 992      | 97.5%  | 97.4%     | 65.1%      |
| Scenes from the SDK's own tests, in Chromium     | 400      | 100.0% | 100.0%    | 98.8%      |

- **SmartDoc is level.** The difference is -0.13 points, and 95% of redrawn sets of clips lie between -0.86 and
  +0.57. For the pile it is -2.2 points (-8.0 to +3.1), so that loss can be chance as well.
- The rendered sets with 1,000 pictures include about 15% without a page, which are not in the share.
- False alarms on 2,000 rendered scenes without a page stay at 0.5%. On black sheets without a page they fell from
  14.6% to 1.4%.

![Pages on black sheets](balanced/black-sheets.jpg)

Orange is the new model, blue the one before. All pages are fictional.

## Does the outline still jump?

Each of 200 scenes was moved a little eight times, as by a hand. A jump is a corner that moves by more than 3% of
the picture, or a page that is found once and not the next time.

| Share of jumps      | Before | Now       | DocAligner |
| ------------------- | ------ | --------- | ---------- |
| Black sheet or case | 14.0%  | **2.7%**  | 11.4%      |
| Black desk          | 5.2%   | **2.5%**  | 6.4%       |
| White desk          | 9.9%   | 10.0%     | 20.6%      |
| Mixed scenes        | 1.7%   | 2.5%      | 8.3%       |
| Pile, things across | 12.2%  | **18.1%** | 23.8%      |

## What got worse

- **Piles:** 2.6 points fewer good pages in rendered scenes, and more jumps.
- **Narrow bars along the top edge** on a desk of the same colour are taken for the desk in 52.2% instead of 49.3%,
  wide ones in 7.4% instead of 5.4%. In the SDK's benchmark it is 60 of 102 letters and invoices, before 52 of 103.
- **In the SDK's benchmark** 197 instead of 199 of 200 pages are found well, and one capture in dim light fails, see
  [there](../../docs/benchmark.md#reading-the-page).

## White backgrounds and piles

SmartDoc's pile is a single desk: white sheets on white sheets on a pale desk, with pens and a cable across the
page. That is much harder than most piles, and may be why its numbers look worse than use feels. Rendered white
desks (85.5%) and piles (75.8%) remain the weakest kinds of scenes.

## How it came about

1. **Contrast run** (`configs/contrast.toml`): 100,000 steps from the full run's weights, 212 minutes. It solved the
   black backgrounds, but fell to 97.0% on SmartDoc. It took the edge of the print for the edge of the page.
2. **The likely cause:** 15% of the larger sheets had the paper's colour. A page on such a sheet looks like a page
   with a margin.
3. **Balanced run** (`configs/balanced.toml`): 40,000 steps from the average of both models' weights, 83 minutes,
   with black sheets only, fewer white desks and more printed frames.

These changes came together, so it is not known how much each of them helped.

## 4 and 8 bits

Half of all weights have 4 bits, the others 8. The network computes with rounded weights during the whole balanced
run, so it learns to live with them.

| File                                          | Bytes     | With brotli | SmartDoc, good |
| --------------------------------------------- | --------- | ----------- | -------------- |
| Balanced run, 16 bits                         | 2,396,190 | 2.09 MB     | 97.7%          |
| **Balanced run, 4 and 8 bits, shipped**       | 953,950   | 0.80 MB     | 97.9%          |
| Contrast run, 16 bits                         | 2,396,190 | 2.09 MB     | 97.0%          |
| Contrast run, 8 bits, rounded afterwards      | 1,248,821 | 1.06 MB     | 96.7%          |
| Contrast run, 4 and 8 bits, afterwards        | 953,950   | 0.80 MB     | 96.9%          |
| Contrast run, 4 and 8 bits, trained           | 953,950   | 0.80 MB     | 97.1%          |
| Contrast run, large layers 4 bits, afterwards | 812,956   | 0.65 MB     | 96.0%          |
| Contrast run, large layers 4 bits, trained    | 812,956   | 0.65 MB     | 95.3%          |

"Trained" are 14,000 more steps with rounding, so they had more training too. The time per run stays the same:
21 ms before and now, in Chromium on a desktop, one thread. DocAligner takes 52 ms.

## Read this with care

- **The owner's photos are not a blind test.** They were never trained on, but looking at them gave the idea for
  round corners, seams and sheets that lie apart. They are 37 photos from one phone, and their outlines were first
  suggested by the old model, then corrected.
- **SmartDoc decided the last step.** Its failures showed what was wrong with the contrast run, and this file was
  chosen among several with it.
- The black surroundings of the SmartDoc pictures are painted in, by code like that of the training scenes.
- **No phone was used.**

## Repeat it

After the full run (see the [README](../README.md)):

```sh
uv run stillscan-training train --config configs/contrast.toml --run runs/contrast
uv run stillscan-training blend runs/full runs/contrast --to runs/blend
uv run stillscan-training train --config configs/balanced.toml --run runs/balanced
uv run stillscan-training export --run runs/balanced
uv run stillscan-training quantize --run runs/balanced
uv run stillscan-training compare before=runs/full/page-detector-256-fp16.onnx \
  now=runs/balanced/page-detector-256-w4-w8.onnx --to runs/compare/balanced.json
uv run stillscan-training band-report now=runs/balanced/page-detector-256-w4-w8.onnx
```
