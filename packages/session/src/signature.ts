import {
  applyHomography,
  homographyBetweenQuads,
  mapQuad,
  quadFromSize,
  type PixelImage,
  type Quad,
} from '@stillscan/core';

/** Cells per side. With 24, a cell covers about 8 x 11 mm of an A4 page, or two text lines. */
const GRID_SIZE = 24;

/** Samples per side of a cell. */
const CELL_SAMPLES = 4;

/** Share of the page left out on every side, where a corner that is slightly off shows the desk. */
const MARGIN = 0.04;

/** Every cell is compared with the mean of the cells up to this far away, which removes shadows and falling light. */
const NEIGHBOURHOOD = 4;

/** Keeps the logarithm of black finite. */
const BLACK_LEVEL = 0.02;

/** Variance of an empty page (about 2 % contrast), so that noise on blank paper is no difference. */
const EMPTY_VARIANCE = 4e-4;

/**
 * A very coarse picture of a page: how much lighter or darker each of 24 x 24
 * cells is than its surroundings, seen from straight above.
 *
 * It answers one question: did what lies there change a lot? In simulated
 * detector pictures (288 x 512, corners up to 1 % off, tilt, dim light) the
 * same page stayed within a distance of 0.26, and another kind of document was
 * at least 0.65 away. Two documents with the same layout look alike: letters
 * 0.10 to 0.20, invoices 0.07 to 0.38, copies of one form 0.05 at most. So a
 * small distance does **not** prove that it is the same page.
 */
export type PageSignature = readonly number[];

/** Subtracts from every cell the mean of its neighbourhood. */
const removeLighting = (cells: readonly number[]): readonly number[] =>
  cells.map((value, i) => {
    const row = Math.floor(i / GRID_SIZE);
    const column = i % GRID_SIZE;
    const lastRow = Math.min(GRID_SIZE - 1, row + NEIGHBOURHOOD);
    const lastColumn = Math.min(GRID_SIZE - 1, column + NEIGHBOURHOOD);
    let sum = 0;
    let count = 0;
    for (let r = Math.max(0, row - NEIGHBOURHOOD); r <= lastRow; r++) {
      for (let c = Math.max(0, column - NEIGHBOURHOOD); c <= lastColumn; c++) {
        sum += cells[r * GRID_SIZE + c];
        count++;
      }
    }
    return value - sum / count;
  });

/**
 * Takes the signature of the page inside `quad`.
 *
 * Use a small picture, such as the one the detector gets. In a full camera
 * frame the few samples would hit or miss single letters. Returns nothing for
 * corners that cannot belong to a page.
 */
export const createPageSignature = (
  { data, width, height }: Extract<PixelImage, { format: 'rgba8' }>,
  quad: Quad,
): PageSignature | undefined => {
  const steps = GRID_SIZE * CELL_SAMPLES;
  const border = steps * MARGIN;
  const toPicture = homographyBetweenQuads(
    mapQuad(quadFromSize({ width: steps, height: steps }), ({ x, y }) => ({
      x: x === 0 ? -border : x + border,
      y: y === 0 ? -border : y + border,
    })),
    quad,
  );
  if (!toPicture) {
    return undefined;
  }
  const luminance = (x: number, y: number): number => {
    const column = Math.min(Math.max(x, 0), width - 1);
    const row = Math.min(Math.max(y, 0), height - 1);
    const i = (row * width + column) * 4;
    return (
      (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255
    );
  };
  const sample = (column: number, row: number): number => {
    const p = applyHomography(toPicture, { x: column + 0.5, y: row + 0.5 });
    const [x, y] = [p.x - 0.5, p.y - 0.5];
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - x0, y - y0];
    const top = luminance(x0, y0) * (1 - fx) + luminance(x0 + 1, y0) * fx;
    const bottom =
      luminance(x0, y0 + 1) * (1 - fx) + luminance(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
  const cells = new Array<number>(GRID_SIZE * GRID_SIZE).fill(0);
  for (let row = 0; row < steps; row++) {
    for (let column = 0; column < steps; column++) {
      const cell =
        Math.floor(row / CELL_SAMPLES) * GRID_SIZE +
        Math.floor(column / CELL_SAMPLES);
      cells[cell] += sample(column, row) / CELL_SAMPLES ** 2;
    }
  }
  // In logarithms, less light is a constant that the neighbourhood takes away.
  return removeLighting(cells.map((value) => Math.log(value + BLACK_LEVEL)));
};

const meanProduct = (a: PageSignature, b: PageSignature): number =>
  a.reduce((sum, value, i) => sum + value * b[i], 0) / a.length;

/** The same page after the phone was turned by 90 degrees. */
const quarterTurn = (cells: PageSignature): PageSignature =>
  cells.map((_, i) => {
    const row = Math.floor(i / GRID_SIZE);
    const column = i % GRID_SIZE;
    return cells[(GRID_SIZE - 1 - column) * GRID_SIZE + row];
  });

/**
 * How different two pages look: 0 is the same, about 1 is unrelated. Light
 * does not count, and neither do quarter turns, because the corners change
 * their names when the phone is turned.
 */
export const signatureDistance = (
  a: PageSignature,
  b: PageSignature,
): number => {
  const varianceA = meanProduct(a, a);
  const varianceB = meanProduct(b, b);
  let turned = b;
  let similarity = -1;
  for (let turn = 0; turn < 4; turn++) {
    similarity = Math.max(
      similarity,
      (2 * meanProduct(a, turned) + EMPTY_VARIANCE) /
        (varianceA + varianceB + EMPTY_VARIANCE),
    );
    turned = quarterTurn(turned);
  }
  return 1 - similarity;
};
