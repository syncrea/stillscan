# Benchmark

How well does the SDK find a page, and when is a stack easier to read than the sharpest single frame? `pnpm bench` answers both with the real SDK in headless Chromium: worker, model, collector, straightening and the default look. It takes two to three minutes. `BENCH=full pnpm bench` runs the longer version that these tables come from, in about 25 minutes, and `BENCH=noise pnpm bench` the noise curve, in about 35.

## Conclusions

1. **In dim light stacking decides whether a page can be read.** At 1080 x 1920, 40 % of the words became 92 %, and every one of the 12 pages got better. At 3072 x 4080 it was 89 % and 98 %.
2. **In good light it hardly matters.** Both read about as well as the clean document allows. The stack has less noise, but Tesseract does not need that.
3. **With a shaky hand in medium light it does not help.** 94 % for the single frame against 89 % for the stack, and nearly all of the difference is one page. In 5 of 12 captures too few frames were sharp enough, so both are single frames.
4. **Stacking helps most where pixels are few.** In dim light it wins 52 points at 1080p and 10 at the large size.
5. **Pages are found reliably, on simulated photos.** 98.5 % with an overlap above 0.9.

## What the numbers do not say

- **All pictures are simulated.** Flat paper, straight edges, one light. No rolling shutter, no curved or folded page, no focus errors, and none of the noise removal a phone's camera does on its own. That noise removal already takes away a part of what stacking can win, so expect a smaller gain on a phone.
- **The noise is a guess.** "Dim" means a tenth of the light, three times the noise and an exposure of 1/30 s. No phone was measured for it.
- **Words are all or nothing.** Tesseract sometimes skips a whole block of a page that a person reads without effort. In the shaky run one form went from 57 % to 7 %, and the other eleven pages changed by no more than 2.3 points. Look at averages, not at single pages.
- **Time is only simulated.** The computer draws without a GPU. In the reading test the simulated camera shows a new frame every 250 ms, about as long as the measured phone looks at one, and the shutter comes 0.5 s after the first outline. At the large size all of these times and the limits are 3.6 times longer. See the device lab for phones.

## Finding the page

| Picture                           | IoU above 0.9 | Median IoU | Median corner error | 90 % below |
| --------------------------------- | ------------- | ---------- | ------------------- | ---------- |
| Whole                             | 98.5 %        | 0.998      | 0.06 %              | 1.48 %     |
| Cut to the page and 5 % around it | 97.5 %        | 0.997      | 0.15 %              | 1.52 %     |

200 pages of four kinds on four surfaces, up to 25 degrees tilted, bright to dim, at 720 x 960. They go through `importImage`, so nothing helps the model, and the corners are moved onto the paper's edges. The corner error is the mean of the four corners as a share of the page's diagonal. The second row shows pictures that end close to the page.

On 50 pictures without a page it claimed to see one twice.

## Reading the page

| Camera      | Condition  | Pages | Sharpest frame | Stack  | Better / worse | Frames in a stack | No stack | Noise left     |
| ----------- | ---------- | ----- | -------------- | ------ | -------------- | ----------------- | -------- | -------------- |
| 1080 x 1920 | good light | 12    | 97.4 %         | 97.7 % | 5 / 4          | 4 to 7            | 0        | 0.002 to 0.003 |
| 1080 x 1920 | dim light  | 12    | 39.9 %         | 92.2 % | 12 / 0         | 4 to 12           | 0        | 0.020 to 0.061 |
| 1080 x 1920 | shaky hand | 12    | 93.9 %         | 89.4 % | 3 / 5          | 3 to 9            | 5        | 0.005 to 0.009 |
| 3072 x 4080 | good light | 3     | 99.5 %         | 99.5 % | 0 / 0          | 5 to 7            | 0        | 0.002 to 0.003 |
| 3072 x 4080 | dim light  | 3     | 88.5 %         | 98.2 % | 3 / 0          | 10 to 12          | 0        | 0.018 to 0.020 |

- **Pages** are letters, invoices and forms with different content.
- **Sharpest frame** and **Stack** are the words that Tesseract reads exactly, digits included, from the exported JPEG. Both see the same 13 frames.
- **Better / worse** counts pages on which the stack beats the single frame, and the other way round.
- **No stack** counts captures where the sharpest frame was the result anyway, here because too few others were sharp enough.
- **Noise left** is what the collector reports, see `noiseTarget`. The default target is 0.003.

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

## What it changed

Found with these simulations and fixed:

- In good light people held still for a stack that nobody can tell from a single frame. Now the noise decides.
- In dim light nearly every stack was thrown away, because it was a little less sharp than the best frame. Now noisy frames allow more loss.
- Without room around the picture the model did not find one page in five closely enough, and two in five when the picture ended close to the page. Now it always gets some.
- The model's corners were 3 to 10 pixels off at 1080 x 1440. Now they end on the paper's edges, mostly less than one pixel off.

Still open: except on a white table, the model takes a dark band at the top of a page for a part of the desk. The simulated letters and invoices have such a band, and about 1 cm is cut off there. They cause most of the larger corner errors.

## How exactly frames are aligned

That is a test, not a part of this benchmark: `align.test.ts` in `packages/fusion` holds the mean error of a flat page below 0.1 pixels, in dim light and with large movements too.

## How it runs

The simulator (`packages/testing`) draws a fictional document and a hand-held burst of it. For reading, a simulated camera shows every frame once, because a repeated frame would let the stack average copies of the same noise. The language data comes with npm packages and nothing is downloaded. The exported pages stay in `apps/benchmark/tmp/` to look at.
