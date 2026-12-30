# Benchmark

How well does the SDK find a page, and when is a stack easier to read than the sharpest single frame? `pnpm bench` answers both with the real SDK in headless Chromium: worker, model, collector, straightening and the default look. It takes two to three minutes. `BENCH=full pnpm bench` runs the longer version that these tables come from, in about 25 minutes, and `BENCH=noise pnpm bench` the noise curve and the hold table, in about 45. The benchmark takes our own page detection model; `MODEL=docaligner` in front of it takes DocAligner instead.

## Conclusions

1. **In dim light merging decides whether a page can be read.** At 1080 x 1920, 41 % of the words became 88 %, and 11 of 12 pages got better. At 3072 x 4080 it was 85 % and 97 %.
2. **In good light one frame is enough, so nobody waits.** All 15 captures took a single frame, held for less than 0.1 s, and read as well as a stack.
3. **With a shaky hand in medium light it makes little difference.** 93 % for the sharpest frame, 96 % as shipped, with as many pages better as worse.
4. **The time limit costs a little in dim light.** 88 % against 92 % when nearly every frame was merged, however long that took. Holding for longer than 1.5 s did not win it back, see below.
5. **Pages are found reliably, on simulated photos.** 98.5 % with an overlap above 0.9.

## What the numbers do not say

- **All pictures are simulated.** Flat paper, straight edges, one light. No rolling shutter, no curved or folded page, no focus errors, and none of the noise removal a phone's camera does on its own. That noise removal already takes away a part of what stacking can win, so expect a smaller gain on a phone.
- **The noise is a guess.** "Dim" means a tenth of the light, three times the noise and an exposure of 1/30 s. No phone was measured for it.
- **Words are all or nothing.** Tesseract sometimes skips a whole block of a page that a person reads without effort. In the shaky run one form went from 57 % to 7 %, and the other eleven pages changed by no more than 2.3 points. Look at averages, not at single pages.
- **Time is only simulated.** The computer draws without a GPU. In the reading test the simulated camera shows a new frame every 250 ms, about as long as the measured phone looks at one, and the shutter comes 0.5 s after the first outline. At the large size all of these times and the limits are 3.6 times longer. See the device lab for phones.

## Finding the page

| Model            | Picture                           | IoU above 0.9 | Median IoU | Median corner error | 90 % below | Not found |
| ---------------- | --------------------------------- | ------------- | ---------- | ------------------- | ---------- | --------- |
| Our own, default | Whole                             | 98.5 %        | 0.998      | 0.04 %              | 1.30 %     | 3 of 200  |
| Our own, default | Cut to the page and 5 % around it | 98.0 %        | 0.998      | 0.04 %              | 0.99 %     | 4 of 200  |
| DocAligner       | Whole                             | 98.5 %        | 0.998      | 0.06 %              | 1.48 %     | 0 of 200  |
| DocAligner       | Cut to the page and 5 % around it | 97.5 %        | 0.997      | 0.15 %              | 1.52 %     | 0 of 200  |

200 pages of four kinds on four surfaces, up to 25 degrees tilted, bright to dim, at 720 x 960. They go through `importImage`, so nothing helps the model, and the corners are moved onto the paper's edges. The corner error is the mean of the four corners as a share of the page's diagonal. The rows "Cut" show pictures that end close to the page.

The rows of our own model are from 2026-12-30, with the model trained for black backgrounds. The one before had 99.5 % and 98.0 %, and cut off 52 of 103 bars. These pages hold none of the black sheets the new one is for, see its [report](../training/reports/balanced.md).

On 50 pictures without a page our model claimed to see none, DocAligner two.

**The coloured bar along the upper edge** is still a problem. The letters and invoices have one, 3 % of the page's height. Our model took its lower side for the edge of the page in 60 of the 102 such pages it found, DocAligner in 85 of 104. A page counts when at least half of the bar is cut off.

The live picture is made smaller in another way, straight from the planes the camera delivers. The same pages through that path, measured with DocAligner only: 99.0 % and 98.0 %, and three false finds in 50. No page is lost by it.

## Reading the page

This table and the ones below were measured with DocAligner. What our own model changes comes right after it.

| Camera      | Condition  | Pages | Sharpest frame | As shipped | Before | Better / worse | Single frames | Frames in a stack | Held after the shutter |
| ----------- | ---------- | ----- | -------------- | ---------- | ------ | -------------- | ------------- | ----------------- | ---------------------- |
| 1080 x 1920 | good light | 12    | 97.3 %         | 98.0 %     | 98.2 % | 4 / 2          | 12            |                   | 0.00 to 0.07 s         |
| 1080 x 1920 | dim light  | 12    | 40.5 %         | 88.4 %     | 92.2 % | 11 / 1         | 0             | 4 to 7            | 1.50 s                 |
| 1080 x 1920 | shaky hand | 12    | 92.7 %         | 95.8 %     | 89.2 % | 4 / 4          | 2             | 3                 | 0.53 to 1.50 s         |
| 3072 x 4080 | good light | 3     | 99.5 %         | 99.5 %     | 99.5 % | 0 / 0          | 3             |                   | 0.00 s                 |
| 3072 x 4080 | dim light  | 3     | 85.4 %         | 96.9 %     | 98.9 % | 2 / 1          | 0             | 6 to 7            | 1.50 s                 |

`BENCH=dark` reads a dark page: noise of 0.016 in soft blotches, and first frames from before the phone rests. With DocAligner as the page model, the sharpest frame and the scanner read 94.7 % and 94.5 % at 1080 x 1920 (12 pages, stacks of 3 and 4), and 99.0 % and 96.0 % at 3072 x 4080 (3 pages, stacks of 3). So at this noise merging helps nobody to read, which fits the noise curve below.

- **Pages** are letters, invoices and forms with different content.
- **Sharpest frame** and **As shipped** are the words that Tesseract reads exactly, digits included, from the exported JPEG. The sharpest frame is chosen from all 13; the scanner only sees those that come before its limit.
- **Before** is the version that always merged, run on the same computer. It had time for practically every frame, which no person would have held still for.
- **Better / worse** counts pages on which the scanner beats the sharpest frame, and the other way round.
- **Single frames** counts captures that took one frame, because it had little noise or because too few others were sharp enough.

Both models in one more run each, on the same pages and the same computer, words read as shipped:

| Camera      | Condition  | Our own model | DocAligner |
| ----------- | ---------- | ------------- | ---------- |
| 1080 x 1920 | good light | 97.6 %        | 97.6 %     |
| 1080 x 1920 | dim light  | 89.3 %        | 90.0 %     |
| 1080 x 1920 | shaky hand | 94.2 %        | 93.0 %     |
| 3072 x 4080 | good light | 99.5 %        | 99.5 %     |

That is no difference: two runs with the same model differ as much. Dim light at 3072 x 4080 is missing, because the simulator ran out of memory there with either model.

The model of 2026-12-30, one run: 97.8 % in good light, 90.5 % in dim light and 93.9 % with a shaky hand, and 99.5 % in good light at 3072 x 4080. **Dim light at 3072 x 4080 stops with `capture-failed`** on its first letter, also when that row runs alone, while the model before and DocAligner get through. The outline moves by half a percent there, between the edge of the paper and the coloured bar. The scanner then takes the page for another one and throws its frames away, and the simulated camera has no more to show. A real camera goes on, so it would only take longer. The new model does not cause this more often: in 180 simulated captures frames were thrown away in 12, and in 11 with the model before.

Drawn without any camera, the same kinds of documents reach 99.5 %. That is the ceiling.

## From which noise on merging pays

| Noise of one frame | Sharpest frame | Few merged | More merged | All merged | Noise left     |
| ------------------ | -------------- | ---------- | ----------- | ---------- | -------------- |
| 0.006              | 97.3 %         | 97.9 %     | 97.9 %      | 97.8 %     | 0.002          |
| 0.013              | 96.3 %         | 97.3 %     | 97.4 %      | 97.2 %     | 0.005 to 0.006 |
| 0.020              | 97.5 %         | 97.0 %     | 97.9 %      | 97.6 %     | 0.007 to 0.008 |
| 0.027              | 96.3 %         | 96.8 %     | 96.7 %      | 95.6 %     | 0.012          |
| 0.044              | 93.2 %         | 94.6 %     | 94.7 %      | 94.7 %     | 0.021 to 0.022 |
| 0.073              | 40.5 %         | 93.1 %     | 93.6 %      | 93.5 %     | 0.030 to 0.031 |

Words read on 12 pages per row at 1080 x 1920, from good light to a tenth of it. Every column sees the same 13 frames. "Few" ended with mostly 3 to 7 frames, "more" with 3 to 11, "all" with 3 to 12: the scanner merges what is at hand, so the columns overlap.

- **Up to 0.027 merging changes nothing that can be read.** The columns differ by about a point, up and down.
- **At 0.044 it helps a little, at 0.073 it decides everything.**
- **`noiseTarget` is 0.012,** less than half of where the gain begins. The simulated noise is independent from pixel to pixel. A phone smooths its pictures first: the noise that is left measures lower than the harm it did. The good light of the measured phone gave 0.004 to 0.005, well below.
- **Do not trust this threshold alone.** It has to be checked on real captures in dim light. That is why every capture reports its noise, its brightness and, where the browser tells, ISO and exposure time.

## How long the hold in dim light may be

| Longest hold | Words read | Frames in a stack | Average | Single frames |
| ------------ | ---------- | ----------------- | ------- | ------------- |
| 0.5 s        | 55.0 %     | 3                 | 3.0     | 8             |
| 1 s          | 83.5 %     | 3 to 5            | 3.8     | 0             |
| 1.5 s        | 90.1 %     | 4 to 7            | 5.4     | 0             |
| 2 s          | 89.3 %     | 4 to 9            | 6.5     | 0             |
| 2.5 s        | 91.2 %     | 3 to 10           | 6.8     | 0             |

The same 12 pages in a tenth of the light, at 1080 x 1920. **Up to 1.5 s every half second pays, after that it does not:** the last three rows differ by less than two points. So `noisyTimeLimit` is 1.5 s. The table counts on a phone that looks at four frames a second.

## How long people hold still

Not a measurement of a phone, but the real SDK in Chromium with an artificial delay: every step takes at least as long as it took on the measured phone when nothing else ran (score 265 ms, align 160, merge 160, open 100, read 270, comparing the sharpness 420). A page at rest appears, and the clock runs until the picture is taken. Medians of 7 captures, the slowest in brackets.

| One detection takes | Light | Capture   | Before: rest to taken | Now: rest to taken | Before: shutter to taken | Now: shutter to taken |
| ------------------- | ----- | --------- | --------------------- | ------------------ | ------------------------ | --------------------- |
| 380 ms              | good  | automatic | 4.4 s (4.5)           | 1.3 s (2.4)        | 2.5 s (2.6)              | 0.0 s (0.0)           |
| 380 ms              | good  | by hand   |                       |                    | 2.4 s (2.5)              | 0.1 s (0.2)           |
| 380 ms              | dim   | automatic | 4.5 s (5.0)           | 2.7 s (2.8)        | 2.5 s (2.6)              | 1.5 s (1.5)           |
| 300 ms              | good  | automatic | 6.1 s (6.2)           | 0.9 s (1.1)        | 3.5 s (3.6)              | 0.0 s (0.0)           |
| 300 ms              | dim   | automatic | 6.1 s (6.4)           | 2.4 s (2.6)        | 3.5 s (3.6)              | 1.5 s (1.5)           |
| 150 ms              | good  | automatic | 5.5 s (5.6)           | 0.7 s (0.9)        | 3.5 s (3.6)              | 0.0 s (0.0)           |
| 150 ms              | dim   | automatic | 5.4 s (5.5)           | 2.2 s (2.4)        | 3.5 s (3.5)              | 1.5 s (1.5)           |

- **Before** is the version with one worker, a steady time of 0.8 s and a limit of 2 s.
- In good light nobody waits after the shutter any more. What is left is noticing the page and seeing that it rests.
- In dim light the longer hold is used up to its limit, and pays: mostly 5 to 7 frames are merged, against 3 or a single one before. The page itself is not ready sooner than before: about 5.5 to 6 s after the shutter, because the merging that nobody waits for any more still has to be done. In good light it is ready after 2.2 to 2.4 s, against 4.7 to 5.7 s.

## A moving hand

`BENCH=moving` lets a page swing 4 mm to each side, up to 2 cm per second, with an exposure of 1/30 s. The scanner decides itself when to take the picture. "Before" is version 0.1.0.

| Camera      | Pages | Runs | Before           | Now              | Worst page before | Worst page now |
| ----------- | ----- | ---- | ---------------- | ---------------- | ----------------- | -------------- |
| 1080 x 1920 | 12    | 2    | 95.5 %, 95.5 %   | 96.2 %, 96.2 %   | 75 %              | 82 %           |
| 3072 x 4080 | 3     | 4    | 99.5 % each time | 98.8 % to 99.2 % | 99 %              | 98 %           |

Measured on 2026-12-29 with our own model, both versions side by side on the same computer, each on its own processor cores. **These numbers do not show that a moving hand reads better now.** An earlier single run on another computer had 87.8 % before and 98.8 % now at 3072 x 4080. That gain did not show again in four runs. What the change is for, a scanner that stops looking after three frames on a phone, depends on when the frames arrive, and this simulation does not reproduce it reliably. Only a phone can tell.

The other conditions, one run each, words read as shipped:

| Camera      | Condition  | Pages | Before | Now    |
| ----------- | ---------- | ----- | ------ | ------ |
| 1080 x 1920 | good light | 12    | 97.4 % | 97.6 % |
| 1080 x 1920 | dim light  | 12    | 89.1 % | 88.8 % |
| 1080 x 1920 | shaky hand | 12    | 94.6 % | 94.6 % |
| 1080 x 1920 | dark page  | 12    | 92.9 % | 92.9 % |
| 3072 x 4080 | good light | 3     | 99.5 % | 99.5 % |

Nothing got worse.

**A steady hand does not wait longer.** The real SDK in Chromium at 1080 x 1440, without any artificial delay, from the page at rest until the picture is taken. Medians of 7 captures, the fastest and the slowest in brackets:

| Tremor      | Before                | Now                   |
| ----------- | --------------------- | --------------------- |
| none        | 0.41 s (0.38 to 0.42) | 0.39 s (0.37 to 0.41) |
| 0.1 degrees | 0.40 s (0.39 to 0.43) | 0.42 s (0.39 to 0.43) |
| 0.2 degrees | 0.38 s (0.38 to 0.41) | 0.38 s (0.38 to 0.48) |
| 0.3 degrees | 0.24 s (0.24 to 2.09) | 0.70 s (0.24 to 2.09) |

With the strongest tremor the scanner waits for a calmer moment now.

How much blur print can bear, on a letter, an invoice and a form without tremor, 1080 x 1440 and 3072 x 4080, with the movement along the lines, across them and in between:

| Blur on the paper         | None  | 0.15 mm     | 0.25 mm     | 0.35 mm    | 0.5 mm     |
| ------------------------- | ----- | ----------- | ----------- | ---------- | ---------- |
| Words read at 1080 x 1440 | 77 %  | 75 to 77 %  | 73 to 84 %  | 48 to 74 % | 9 to 76 %  |
| Words read at 3072 x 4080 | 100 % | 99 to 100 % | 96 to 100 % | 85 to 96 % | 47 to 98 % |

## What it changed

Found with these simulations and fixed:

- In good light people held still for a stack that nobody can tell from a single frame. Now the noise decides.
- In dim light nearly every stack was thrown away, because it was a little less sharp than the best frame. Now noisy frames allow more loss.
- Without room around the picture DocAligner did not find one page in five closely enough, and two in five when the picture ended close to the page. Now it always gets some.
- DocAligner's corners were 3 to 10 pixels off at 1080 x 1440. Now they end on the paper's edges, mostly less than one pixel off.

Still open: a dark band at the top of a page is often taken for a part of the desk, see [above](#finding-the-page). About 1 cm is cut off there. Such pages cause most of the larger corner errors. Our own model does it less often than DocAligner, but still in more than half of them.

## How exactly frames are aligned

That is a test, not a part of this benchmark: `align.test.ts` in `packages/fusion` holds the mean error of a flat page below 0.1 pixels, in dim light and with large movements too.

## How it runs

The simulator (`packages/testing`) draws a fictional document and a hand-held burst of it. For reading, a simulated camera shows every frame once, because a repeated frame would let the stack average copies of the same noise. The language data comes with npm packages and nothing is downloaded. The exported pages stay in `apps/benchmark/tmp/` to look at.
