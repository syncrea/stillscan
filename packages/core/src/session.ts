import type { CaptureOrigin } from './capture';
import type { Enhancement } from './enhancement';
import type { Size } from './geometry';
import type { PageRotation } from './page-rotation';
import type { PageProportions } from './page-size';
import type { Quad } from './quad';

/** What the person should do next, highest priority first. `ready` means nothing is wrong. */
export const HINT_CODES = [
  'no-page',
  'too-dark',
  'too-far',
  'too-tilted',
  'page-cut-off',
  'hold-longer',
  'hold-still',
  'ready',
] as const;

/** One of `HINT_CODES`. */
export type HintCode = (typeof HINT_CODES)[number];

/** Where a page's picture came from. */
export type PageSource =
  /** Taken with the camera. */
  | { readonly type: 'camera'; readonly capture: CaptureOrigin }
  /** Made of a photo with `importImage`. */
  | { readonly type: 'import' };

/** What an app can know about a page of the session. Plain data; the images stay with the session. */
export interface PageInfo {
  /** Names the page in calls. A page that is taken again gets a new one. */
  readonly id: string;
  /** Whether it is from the camera or a photo, and how the picture was taken. */
  readonly source: PageSource;
  /** `false` when no page was found and the whole picture was taken. */
  readonly isDetected: boolean;
  /**
   * The corners in use, in pixels of the kept source picture. That picture is
   * never rotated: draw the corners on what `exportSource` returns, whatever
   * `rotation` says.
   */
  readonly quad: Quad;
  /** Size of the kept source picture. A rotation of the page does not change it. */
  readonly sourceSize: Size;
  /** By how many degrees the page is rotated clockwise, see `setRotation`. 0 for a new page. */
  readonly rotation: PageRotation;
  /**
   * The proportions of the page image. They fit `size`, so `aspectRatio` is
   * the other way round while the page is rotated by 90 or 270 degrees.
   */
  readonly proportions: PageProportions;
  /** Size of the page image as `exportPage` writes it. A rotation by 90 or 270 degrees swaps width and height. */
  readonly size: Size;
  /** The look in use. */
  readonly enhancement: Enhancement;
}

/** How to write a page image to a file. */
export interface ExportOptions {
  /**
   * File format. Not every browser can write WebP.
   * @defaultValue `'jpeg'`
   */
  readonly format: 'jpeg' | 'png' | 'webp';
  /**
   * 0 to 1. Ignored for PNG.
   * @defaultValue `0.9`
   */
  readonly quality?: number;
  /** Longest side in pixels. The image is scaled down to it, never up. */
  readonly maxLongSide?: number;
}
