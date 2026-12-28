import { createBurst } from './burst';
import { createDocument } from './documents';
import { drawDocument } from './page-image';

const brightnessAt = (
  data: Uint8ClampedArray | Uint16Array,
  index: number,
): number => data[index * 4 + 1];

describe('drawDocument', () => {
  it('draws readable text on paper that a burst can photograph', () => {
    const document = createDocument('form', 1);
    const image = drawDocument(document, 4);
    expect(image.width).toBe(840);
    // The heading's strip has ink, the margin has none.
    const inkIn = (x0: number, x1: number, y0: number, y1: number): number => {
      let count = 0;
      for (let y = y0 * 4; y < y1 * 4; y++) {
        for (let x = x0 * 4; x < x1 * 4; x++) {
          count += brightnessAt(image.data, y * image.width + x) < 100 ? 1 : 0;
        }
      }
      return count;
    };
    expect(inkIn(20, 90, 40, 46)).toBeGreaterThan(300);
    expect(inkIn(0, 18, 40, 290)).toBe(0);

    const burst = createBurst({
      seed: 1,
      imageSize: { width: 270, height: 480 },
      page: { image, size: document.size },
    });
    const frame = burst.frame(0);
    expect(frame).toMatchObject({ width: 270, height: 480, isClosed: false });
    frame.close();
  });
});
