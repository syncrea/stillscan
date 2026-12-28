import type {
  Enhancement,
  ExportOptions,
  PageInfo,
  Quad,
  Result,
  Size,
} from '@stillscan/core';
import type { ScannerState } from '@stillscan/session';

/** What subscribers see. Plain, immutable data. */
export interface ScannerSnapshot extends ScannerState {
  /**
   * How close the picture of the page in view is to the set quality, 0 to 1.
   * It grows while the page is held and starts again with another page.
   */
  readonly pictureProgress: number;
}

/** A camera the person can choose. */
export interface ScannerCamera {
  readonly deviceId: string;
  /** The browser's name for it, in the browser's language. */
  readonly label: string;
}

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

  /** Asks for the camera and shows it in the video element. Reports the granted size. */
  start(
    video: HTMLVideoElement,
    options?: { readonly deviceId?: string },
  ): Promise<Result<{ readonly size: Size }>>;
  /** Releases the camera. The pages stay. */
  stop(): void;
  /** Empty until the person has allowed the camera. */
  listCameras(): Promise<readonly ScannerCamera[]>;
  readonly hasTorch: boolean;
  setTorch(isOn: boolean): Promise<Result<boolean>>;

  /** Takes the page in view, or the whole picture when there is none. */
  capture(options?: CaptureOptions): Promise<Result<PageInfo>>;
  setAutoCapture(isEnabled: boolean): void;
  /** Adds a page from an existing picture. Works without the camera. */
  importImage(image: Blob, options?: CaptureOptions): Promise<Result<PageInfo>>;

  /** Straightens a page again with other corners, in pixels of its source picture. */
  setCorners(pageId: string, quad: Quad): Promise<Result<PageInfo>>;
  setEnhancement(
    pageId: string,
    enhancement: Enhancement,
  ): Promise<Result<PageInfo>>;
  movePage(pageId: string, toIndex: number): void;
  removePage(pageId: string): void;
  clearPages(): void;

  /** The finished page as a file. */
  exportPage(
    pageId: string,
    options?: Partial<ExportOptions>,
  ): Promise<Result<Blob>>;
  /** The picture before straightening, for correcting the corners. */
  exportSource(
    pageId: string,
    options?: Partial<ExportOptions>,
  ): Promise<Result<Blob>>;

  /** Releases the camera, the worker and all pages. The scanner cannot be used afterwards. */
  dispose(): void;
}
