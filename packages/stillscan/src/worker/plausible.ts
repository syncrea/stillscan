import type { Frame, FrameScore } from '@stillscan/core';
import { fromHalfFloat } from '@stillscan/graphics';
import type { PageBrightness } from '../options';

/** A page darker than this is no picture, whatever the reason. */
const BLACK = 0.01;

/** From this brightness on, a page that comes out black was not black before. */
const NOT_DARK = 0.1;

/**
 * Even where a page is full of print, its quietest quarter is calmer than
 * this. An iPhone that had lost its pictures measured 0.5 and 1.6, all good
 * frames of the phones so far less than 0.02.
 */
const MAX_NOISE = 0.5;

/** Points per direction that are looked at in a finished page. */
const POINTS = 40;

/**
 * Whether a camera frame can be a picture of a page. Safari hands out black
 * frames, without any error, when the process that holds its pictures has
 * ended (`RemoteVideoFrameProxy::pixelBuffer` in WebKit).
 */
export const isPlausible = ({ brightness, noise = 0 }: FrameScore): boolean =>
  brightness >= BLACK && noise <= MAX_NOISE;

/** Mean brightness of plain pixels, looked at in a few places. Nothing for other frames. */
export const brightnessOf = ({ content }: Frame): number | undefined => {
  if (content.type !== 'pixels') {
    return undefined;
  }
  const { data, format, width, height } = content.pixels;
  let sum = 0;
  for (let row = 0; row < POINTS; row++) {
    for (let column = 0; column < POINTS; column++) {
      const x = Math.floor(((column + 0.5) * width) / POINTS);
      const y = Math.floor(((row + 0.5) * height) / POINTS);
      const value = data[(y * width + x) * 4 + 1];
      sum += format === 'rgba16f' ? fromHalfFloat(value) : value / 255;
    }
  }
  return sum / POINTS ** 2;
};

/** For a developer's log, for example `source 0.45, straightened 0.00`. */
export const describeBrightness = (brightness: PageBrightness): string =>
  Object.entries(brightness)
    .map(([name, value]) => `${name} ${(value as number).toFixed(2)}`)
    .join(', ');

/**
 * Whether a finished page is black although it cannot be: its picture was
 * lost on the way.
 *
 * @param expected - How bright the page was before. Without it only a
 *   completely black page counts.
 */
export const isLostPicture = (page: Frame, expected?: number): boolean => {
  const brightness = brightnessOf(page);
  return (
    brightness !== undefined &&
    (expected === undefined
      ? brightness === 0
      : expected >= NOT_DARK && brightness < BLACK)
  );
};
