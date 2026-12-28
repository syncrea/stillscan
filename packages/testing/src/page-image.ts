import type { PixelImage } from '@stillscan/core';
import type { FictionalDocument } from './documents';

const PAPER = [250, 249, 246] as const;
const INK = [28, 30, 36] as const;

export interface DrawDocumentOptions {
  /** CSS font family. Load web fonts before drawing. */
  readonly fontFamily?: string;
}

/**
 * Draws a document with real text. Needs a browser (page or worker).
 *
 * @param scale - Pixels per millimetre. Use one to two times what the camera
 *   resolves (`burst.pixelsPerMillimetre`): less looks blurry, more flickers.
 */
export const drawDocument = (
  { size, blocks, texts }: FictionalDocument,
  scale: number,
  { fontFamily = 'Arial, Helvetica, sans-serif' }: DrawDocumentOptions = {},
): PixelImage => {
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const context = new OffscreenCanvas(width, height).getContext('2d');
  if (!context) {
    throw new Error('stillscan testing: no 2D canvas');
  }
  context.fillStyle = `rgb(${PAPER.join(' ')})`;
  context.fillRect(0, 0, width, height);
  blocks.forEach((block) => {
    context.fillStyle = `rgb(${block.colour.join(' ')})`;
    context.fillRect(
      block.x * scale,
      block.y * scale,
      block.width * scale,
      block.height * scale,
    );
  });
  context.fillStyle = `rgb(${INK.join(' ')})`;
  texts.forEach((item) => {
    context.font = `${item.isBold ? 'bold ' : ''}${item.size * scale}px ${fontFamily}`;
    context.textAlign = item.align;
    context.fillText(item.text, item.x * scale, item.baseline * scale);
  });
  const { data } = context.getImageData(0, 0, width, height);
  return { format: 'rgba8', width, height, data };
};

/** Which of the 5 x 7 dots of a character are set: arbitrary, but always the same for a character. */
const isDotSet = (code: number, column: number, row: number): boolean =>
  ((Math.imul(code * 35 + row * 5 + column + 1, 0x9e3779b1) >>> 13) & 7) < 4;

/**
 * Draws a document with a dot pattern for every character. Nobody can read
 * it, but it has the edges and corners of text and works without a browser,
 * for tests of sharpness, alignment and stacking in Node.
 */
export const drawPatternPage = (
  { size, blocks, texts }: FictionalDocument,
  scale: number,
): PixelImage => {
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const data = new Uint8ClampedArray(width * height * 4);
  const fill = (
    [x0, y0, x1, y1]: readonly [number, number, number, number],
    [r, g, b]: readonly [number, number, number],
  ): void => {
    const right = Math.min(width, Math.round(x1 * scale));
    const bottom = Math.min(height, Math.round(y1 * scale));
    for (let y = Math.max(0, Math.round(y0 * scale)); y < bottom; y++) {
      for (let x = Math.max(0, Math.round(x0 * scale)); x < right; x++) {
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
  };
  fill([0, 0, size.width, size.height], PAPER);
  blocks.forEach(({ x, y, width: w, height: h, colour }) =>
    // Thin rules must not vanish between two pixels.
    fill(
      [x, y, x + Math.max(w, 1 / scale), y + Math.max(h, 1 / scale)],
      colour,
    ),
  );
  texts.forEach((item) => {
    const dot = (item.size * 0.72) / 7;
    const advance = dot * 6;
    const left =
      item.align === 'left' ? item.x : item.x - item.text.length * advance;
    [...item.text].forEach((character, index) => {
      if (character === ' ') {
        return;
      }
      for (let i = 0; i < 35; i++) {
        const column = i % 5;
        const row = Math.floor(i / 5);
        if (isDotSet(character.charCodeAt(0), column, row)) {
          const x = left + index * advance + column * dot;
          const y = item.baseline - (7 - row) * dot;
          fill([x, y, x + dot, y + dot], INK);
        }
      }
    });
  });
  return { format: 'rgba8', width, height, data };
};
