import { createRandom } from '@stillscan/testing';
import { analysePaper, type PageThumbnail, type PaperAnalysis } from './paper';

type Colour = readonly [number, number, number];
type Paint = (x: number, y: number) => Colour;

const WIDTH = 362;
const HEIGHT = 512;

/** A thumbnail as the shader makes it: material times light, with the noise that is left after averaging. */
const thumbnail = (material: Paint, light: Paint): PageThumbnail => {
  const random = createRandom(1);
  const data = new Float32Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const [m, l] = [material(x, y), light(x, y)];
      const i = (y * WIDTH + x) * 4;
      m.forEach((value, c) => {
        data[i + c] = value * l[c] * (1 + 0.006 * random.normal());
      });
      data[i + 3] = Math.min(data[i], data[i + 1], data[i + 2]);
    }
  }
  return { width: WIDTH, height: HEIGHT, data };
};

const PAPER: Colour = [0.95, 0.94, 0.92];
const even: Paint = () => [0.8, 0.8, 0.8];

/** Falls to 35 % over about 40 pixels (25 mm on A4), diagonally. */
const shadow: Paint = (x, y) => {
  const share = 1 / (1 + Math.exp(-(x * 0.8 + y * 0.6 - 340) / 10));
  const level = 0.8 * (1 - 0.65 * share);
  return [level, level, level * (1 + 0.08 * share)];
};

const inside = (
  x: number,
  y: number,
  [left, top, right, bottom]: readonly [number, number, number, number],
): boolean => x >= left && x < right && y >= top && y < bottom;

/** Largest relative error of the light found, over the whole page. */
const lightError = (
  { light, paper }: PaperAnalysis,
  truth: Paint,
): { readonly worst: number; readonly typical: number } => {
  const errors = light.channels.flatMap((plane, c) => {
    const reference = paper[c] / (PAPER[c] * 0.8);
    return Array.from(plane, (value, i) =>
      Math.abs(
        value /
          (PAPER[c] * truth(i % WIDTH, Math.floor(i / WIDTH))[c] * reference) -
          1,
      ),
    );
  });
  const sorted = errors.sort((a, b) => a - b);
  return {
    worst: sorted[Math.floor(0.999 * sorted.length)],
    typical: sorted[Math.floor(0.5 * sorted.length)],
  };
};

describe('analysePaper', () => {
  it('finds a soft shadow behind text', () => {
    const text: Paint = (x, y) =>
      inside(x, y, [40, 60, 320, 460]) && y % 9 < 3 && (x * 7 + y) % 5 < 3
        ? [0.1, 0.1, 0.1]
        : PAPER;
    const result = analysePaper(thumbnail(text, shadow), 6);
    const error = lightError(result, shadow);
    expect(error.typical).toBeLessThan(0.02);
    expect(error.worst).toBeLessThan(0.12);
    expect(result.ink).toBeLessThan(0.15);
  });

  it.each([
    ['light grey', [0.82, 0.82, 0.82]],
    ['grey', [0.6, 0.6, 0.6]],
    ['yellow', [0.95, 0.76, 0.15]],
    ['blue', [0.19, 0.35, 0.72]],
  ] as const)(
    'keeps a %s field out of the light, also in a shadow',
    (_, field) => {
      const page: Paint = (x, y) =>
        inside(x, y, [190, 100, 330, 160]) || inside(x, y, [30, 380, 330, 440])
          ? field
          : PAPER;
      const error = lightError(
        analysePaper(thumbnail(page, shadow), 6),
        shadow,
      );
      expect(error.typical).toBeLessThan(0.02);
      expect(error.worst).toBeLessThan(0.12);
    },
  );

  it('sees through a field that cuts the paper in two', () => {
    const page: Paint = (_, y) =>
      y > 200 && y < 300 ? [0.6, 0.6, 0.6] : PAPER;
    const error = lightError(analysePaper(thumbnail(page, shadow), 6), shadow);
    expect(error.worst).toBeLessThan(0.15);
  });

  it('takes the white margin as paper, even when most of the page is coloured', () => {
    const page: Paint = (x, y) =>
      inside(x, y, [20, 20, 342, 492]) ? [0.2, 0.4, 0.7] : PAPER;
    const { paper } = analysePaper(thumbnail(page, even), 6);
    expect(paper[0]).toBeCloseTo(0.95 * 0.8, 1);
    expect(paper[2]).toBeCloseTo(0.92 * 0.8, 1);
  });

  it.each([
    ['white', [0.8, 0.8, 0.8]],
    ['warm', [0.8, 0.5, 0.25]],
    ['bluish', [0.19, 0.42, 0.8]],
  ] as const)(
    'does not take a large yellow box for the paper (%s light)',
    (_, light) => {
      const page: Paint = (x, y) =>
        inside(x, y, [20, 20, 342, 492]) ? [0.95, 0.76, 0.15] : PAPER;
      const { paper } = analysePaper(
        thumbnail(page, () => light),
        6,
      );
      paper.forEach((value, c) =>
        expect(value / (PAPER[c] * light[c])).toBeCloseTo(1, 1),
      );
    },
  );

  it('does not take a small white label for the paper of a coloured page', () => {
    const page: Paint = (x, y) =>
      inside(x, y, [100, 100, 150, 130]) ? PAPER : [0.9, 0.8, 0.4];
    const { paper } = analysePaper(thumbnail(page, even), 6);
    expect(paper[2]).toBeCloseTo(0.4 * 0.8, 1);
  });

  it('assumes even light when there is no blank paper', () => {
    const random = createRandom(2);
    const values = Float32Array.from({ length: WIDTH * HEIGHT }, () =>
      random.between(0.05, 0.8),
    );
    const noise: Paint = (x, y) => {
      const value = values[(y >> 3) * WIDTH + (x >> 3)];
      return [value, value, value];
    };
    const { light } = analysePaper(thumbnail(noise, even), 6);
    const plane = light.channels[0];
    expect(Math.max(...plane.slice(0, 1000))).toBeLessThan(
      1.2 * Math.min(...plane.slice(0, 1000)),
    );
  });
});
