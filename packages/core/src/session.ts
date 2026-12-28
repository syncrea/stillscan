import type { CaptureOrigin } from './capture';
import type { Enhancement } from './enhancement';
import type { Size } from './geometry';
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
  /** The corners in use, in pixels of the kept source picture. */
  readonly quad: Quad;
  /** Size of the kept source picture. */
  readonly sourceSize: Size;
  /** The proportions the page was straightened to. */
  readonly proportions: PageProportions;
  /** Size of the page image. */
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
