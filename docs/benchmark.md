# Benchmark

How well does the SDK find a page, and is a stack easier to read than the sharpest single frame? `pnpm bench` answers both with the real SDK in headless Chromium: worker, model, collector, straightening and the default look. It takes two to three minutes. `BENCH=full pnpm bench` runs the longer version that these tables come from, in about 25 minutes.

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
- **Time is not measured here.** The computer draws without a GPU, so frames come slower and a capture may take longer than the default 2 seconds. See the device lab for phones.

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

## What it changed

Three things were found with these simulations and fixed:

- In dim light nearly every stack was thrown away, because it was a little less sharp than the best frame. Now noisy frames allow more loss.
- Without room around the picture the model did not find one page in five closely enough, and two in five when the picture ended close to the page. Now it always gets some.
- The model's corners were 3 to 10 pixels off at 1080 x 1440. Now they end on the paper's edges, mostly less than one pixel off.

Still open: except on a white table, the model takes a dark band at the top of a page for a part of the desk. The simulated letters and invoices have such a band, and about 1 cm is cut off there. They cause most of the larger corner errors.

## How exactly frames are aligned

That is a test, not a part of this benchmark: `align.test.ts` in `packages/fusion` holds the mean error of a flat page below 0.1 pixels, in dim light and with large movements too.

## How it runs

The simulator (`packages/testing`) draws a fictional document and a hand-held burst of it. For reading, a simulated camera shows every frame once, because a repeated frame would let the stack average copies of the same noise. The language data comes with npm packages and nothing is downloaded. The exported pages stay in `apps/benchmark/tmp/` to look at.
