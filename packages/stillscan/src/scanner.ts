import type {
  Enhancement,
  ExportOptions,
  PageInfo,
  PageRotation,
  Quad,
  Result,
  ScannerError,
  Size,
} from '@stillscan/core';
import type { ScannerState } from '@stillscan/session';

/**
 * Whether pages can be found in the live picture. That takes a model, which is
 * loaded the first time it is needed or with `preload()`. Until it is `ready`
 * there is no outline, no hint and no automatic capture.
 */
export type PageFinding =
  /** Nobody has asked for it yet. */
  | { readonly status: 'not-loaded' }
  /** It is being downloaded and started. */
  | {
      readonly status: 'loading';
      /**
       * How much is downloaded, 0 to 1. Left out when the size of the files is
       * not known. At 1 it is still loading: the model has to be started.
       */
      readonly progress?: number;
    }
  /** Pages are found. */
  | { readonly status: 'ready' }
  /** Pictures can still be taken by hand. `preload()` or the next start tries again. */
  | { readonly status: 'failed'; readonly error: ScannerError };

/** What subscribers see. Plain, immutable data. */
export interface ScannerSnapshot extends ScannerState {
  /**
   * How close the picture of the page in view is to the set quality, 0 to 1.
   * It grows while the page is held and starts again with another page.
   */
  readonly pictureProgress: number;
  /** Whether pages can be found in the live picture yet. */
  readonly pageFinding: PageFinding;
  /** The last failure with everything known about it. It comes and goes with `lastError`. */
  readonly lastFailure?: ScannerError;
  /** The running camera. Left out while there is none. */
  readonly camera?: RunningCamera;
  /** Nothing is detected or captured until `resume()`. */
  readonly isPaused: boolean;
  /** A photo is being made into a page. */
  readonly isImporting: boolean;
  /** The page that the next capture replaces, see `setRetake`. */
  readonly retakePageId?: string;
}

/** The camera whose picture is shown. */
export interface RunningCamera {
  /** Left out when the browser does not tell. */
  readonly deviceId?: string;
  /** Size of the live picture as shown. It changes when the phone is turned. */
  readonly size: Size;
  /** Some phones only know it a moment after the start. */
  readonly hasTorch: boolean;
  /** Whether the light is on. A camera starts with it off. */
  readonly isTorchOn: boolean;
}

/** A camera the person can choose. */
export interface ScannerCamera {
  /** For `start`. */
  readonly deviceId: string;
  /** The browser's name for it, in the browser's language. */
  readonly label: string;
}

/** What to do with a new page. */
export interface CaptureOptions {
  /** Takes the place of this page instead of adding one. */
  readonly replacePageId?: string;
}

/**
 * A document scanner: camera, page detection, capture and the pages taken.
 *
 * Expected failures are results with a code, never exceptions. Every change
 * is told to the subscribers, whoever caused it, so a UI can draw from the
 * snapshot alone.
 */
export interface Scanner {
  /** The current snapshot. The same object until something changes. */
  readonly snapshot: ScannerSnapshot;
  /** Calls the listener after every change, and returns a function that ends it. */
  subscribe(listener: (snapshot: ScannerSnapshot) => void): () => void;

  /**
   * Loads what it takes to find pages, about 6 MB when it is served compressed,
   * so that nobody waits for it after the camera has started. Without it,
   * `start` loads it. Also the way to try again after it failed. The snapshot's
   * `pageFinding` tells how far it is.
   */
  preload(): Promise<Result<undefined>>;

  /** Asks for the camera and shows it in the video element. Reports the granted size. */
  start(
    video: HTMLVideoElement,
    options?: { readonly deviceId?: string },
  ): Promise<Result<{ readonly size: Size }>>;
  /** Releases the camera. The pages stay. */
  stop(): void;
  /** Empty until the person has allowed the camera. */
  listCameras(): Promise<readonly ScannerCamera[]>;
  /** Whether the running camera has a light. Some phones only know it a moment after the start. */
  readonly hasTorch: boolean;
  /**
   * Switches the light and reports whether it is on. Fails with `not-running`
   * without a camera and with `camera-unsupported` without a light.
   */
  setTorch(isOn: boolean): Promise<Result<boolean>>;

  /**
   * Takes the page in view, or the whole picture when there is none. While the
   * model is loading, the picture is taken at once and the page is made when the
   * model is there. If that fails or takes more than 15 seconds, the page is the
   * whole picture. Until the
   * first look after a start, a pause or another capture, nobody knows where
   * the page is: then the whole picture is taken and the page looked for in it.
   * While a capture is running, it returns that one.
   */
  capture(options?: CaptureOptions): Promise<Result<PageInfo>>;
  /** Whether a steady page is captured by itself. `capture()` works either way. */
  setAutoCapture(isEnabled: boolean): void;
  /**
   * The next capture, automatic or manual, replaces this page, and the page in
   * view may be captured again at once. It ends with that capture (a failed
   * one can be repeated), with `undefined`, and when the page is removed.
   */
  setRetake(pageId: string | undefined): void;
  /**
   * Stops detecting and collecting, for example while a person reviews a page.
   * The camera and its live picture go on. A capture that is running is still
   * finished; new ones fail with `not-running`. Without a running camera it
   * does nothing, and stopping or starting the camera ends the pause.
   */
  pause(): void;
  /** Goes on after `pause`. A page that was captured before and is still in view is not captured again by itself. */
  resume(): void;
  /** Adds a page from an existing picture. Works without the camera. */
  importImage(image: Blob, options?: CaptureOptions): Promise<Result<PageInfo>>;

  /**
   * Straightens a page again with other corners, in pixels of its source
   * picture. That picture is never rotated, so the corners are the same
   * whatever the page's rotation is. The page keeps its rotation.
   */
  setCorners(pageId: string, quad: Quad): Promise<Result<PageInfo>>;
  /** Gives a page another look. It is made from the straightened page, so changing it often costs no quality. */
  setEnhancement(
    pageId: string,
    enhancement: Enhancement,
  ): Promise<Result<PageInfo>>;
  /**
   * Rotates a page clockwise, for example when it came out sideways or upside
   * down. The value counts from the page as it was straightened and not from
   * the last rotation, so 0 always brings the original back. `exportPage`
   * writes the rotated page.
   *
   * It costs no quality, however often it is called, and new corners and
   * another look keep it. A page that is taken again starts at 0. Any other
   * number fails with `export-failed`, and the page stays as it was.
   *
   * @example
   * ```ts
   * const next = ((page.rotation + 90) % 360) as PageRotation;
   * await scanner.setRotation(page.id, next);
   * ```
   */
  setRotation(
    pageId: string,
    rotation: PageRotation,
  ): Promise<Result<PageInfo>>;
  /** Moves a page to another place in the list. The first one is 0. An unknown id changes nothing. */
  movePage(pageId: string, toIndex: number): void;
  /** Removes a page and releases its pictures. An unknown id changes nothing. */
  removePage(pageId: string): void;
  /** Removes all pages and releases their pictures. */
  clearPages(): void;

  /** The finished page as a file, rotated as `setRotation` says. The pixels themselves are rotated, there is no note about it in the file. */
  exportPage(
    pageId: string,
    options?: Partial<ExportOptions>,
  ): Promise<Result<Blob>>;
  /** The picture before straightening, for correcting the corners. It is never rotated, so `PageInfo.quad` fits it as it is. */
  exportSource(
    pageId: string,
    options?: Partial<ExportOptions>,
  ): Promise<Result<Blob>>;

  /** Releases the camera, the worker and all pages. The scanner cannot be used afterwards. */
  dispose(): void;
}
