import type { PixelImage, Size } from '@stillscan/core';
import {
  createBurst,
  createDocument,
  drawPatternPage,
  type Burst,
  type BurstOptions,
  type DocumentKind,
} from '@stillscan/testing';

type Page = NonNullable<BurstOptions['page']>;

/** Cuts the top left part out of a page. */
const cutPage = (
  { width, height, data }: PixelImage,
  paper: Size,
  part: Size,
): PixelImage => {
  const partWidth = Math.round((width * part.width) / paper.width);
  const partHeight = Math.round((height * part.height) / paper.height);
  const cut = new Uint8ClampedArray(partWidth * partHeight * 4);
  for (let y = 0; y < partHeight; y++) {
    cut.set(
      data.subarray(y * width * 4, (y * width + partWidth) * 4),
      y * partWidth * 4,
    );
  }
  return { format: 'rgba8', width: partWidth, height: partHeight, data: cut };
};

/** Part of a page, printed as finely as a 4K picture of the whole page would show it. */
export const createPagePart = (
  kind: DocumentKind = 'invoice',
  part: Size = { width: 105, height: 140 },
  scale = 12,
): Page => {
  const document = createDocument(kind, 4);
  return {
    image: cutPage(drawPatternPage(document, scale), document.size, part),
    size: part,
  };
};

/** A small picture with the detail of a 4K one: about eight pixels per millimetre. */
export const DETAIL_SIZE: Size = { width: 960, height: 1280 };

/** A burst over part of a page. Cheap to render, and as detailed as a real one. */
export const createDetailBurst = (options: Partial<BurstOptions>): Burst =>
  createBurst({
    seed: 1,
    imageSize: DETAIL_SIZE,
    page: createPagePart(),
    coverage: 0.88,
    ...options,
  });

type Box = readonly [x: number, y: number, width: number, height: number];

/** A white page with dark boxes, in millimetres, for pages that are hard to align. */
export const createBoxPage = (
  boxes: readonly Box[],
  size: Size = { width: 105, height: 140 },
  scale = 12,
): Page => {
  const width = size.width * scale;
  const height = size.height * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(250);
  for (const [x, y, w, h] of boxes) {
    const right = Math.round((x + w) * scale);
    for (let row = Math.round(y * scale); row < (y + h) * scale; row++) {
      data.fill(
        30,
        (row * width + Math.round(x * scale)) * 4,
        (row * width + right) * 4,
      );
    }
  }
  for (let i = 3; i < data.length; i += 4) {
    data[i] = 255;
  }
  return { image: { format: 'rgba8', width, height, data }, size };
};

/** One short line of writing on an otherwise blank page. */
export const NEARLY_BLANK_PAGE: readonly Box[] = Array.from(
  { length: 12 },
  (_, i): Box => [20 + i * 3, 30, 1.5 + (i % 3) * 0.4, 2 + (i % 2)],
);

/** A table of equal rows, with one mark that is not repeated. */
export const TABLE_PAGE: readonly Box[] = [
  ...Array.from({ length: 24 }, (_, i): Box => [10, 10 + i * 5, 85, 0.3]),
  ...Array.from({ length: 6 }, (_, i): Box => [10 + i * 17, 10, 0.3, 115.3]),
  [32, 62, 6, 1.5],
];
