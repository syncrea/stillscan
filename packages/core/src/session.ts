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
  'hold-still',
  'ready',
] as const;

export type HintCode = (typeof HINT_CODES)[number];

/** Where a page's picture came from. */
export type PageSource =
  | { readonly type: 'camera'; readonly capture: CaptureOrigin }
  | { readonly type: 'import' };

/** What an app can know about a page of the session. Plain data; the images stay with the session. */
export interface PageInfo {
  readonly id: string;
  readonly source: PageSource;
  /** `false` when no page was found and the whole picture was taken. */
  readonly isDetected: boolean;
  /** The corners in use, in pixels of the kept source picture. */
  readonly quad: Quad;
  /** Size of the kept source picture. */
  readonly sourceSize: Size;
  readonly proportions: PageProportions;
  /** Size of the page image. */
  readonly size: Size;
  readonly enhancement: Enhancement;
}

/** How to write a page image to a file. */
export interface ExportOptions {
  readonly format: 'jpeg' | 'png' | 'webp';
  /** 0 to 1. Ignored for PNG. */
  readonly quality?: number;
  /** The image is scaled down to this, never up. */
  readonly maxLongSide?: number;
}
