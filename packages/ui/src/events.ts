import type { PageInfo, ScannerError } from '@syncrea/stillscan';

/** A finished page as the app receives it. */
export interface ScannedPage {
  readonly image: Blob;
  readonly info: PageInfo;
}

export interface CompleteDetail {
  /** In the order the person chose. */
  readonly pages: readonly ScannedPage[];
}

export interface ErrorDetail {
  /** Has the granted size for `resolution-too-low`, and a technical `detail` where there is one. */
  readonly error: ScannerError;
}

export interface PageDetail {
  readonly pageId: string;
}

/** All events of the components. Each element documents which ones it sends. */
export interface StillscanEventMap {
  /** `<stillscan-scanner>`: the person is done. Call `preventDefault()` to keep the pages and stay. */
  readonly 'stillscan-complete': CustomEvent<CompleteDetail>;
  /** The person wants to leave. */
  readonly 'stillscan-cancel': CustomEvent<undefined>;
  /** Something failed. The scanner element also shows it. */
  readonly 'stillscan-error': CustomEvent<ErrorDetail>;
  /** `<stillscan-review>`: the page is fine. */
  readonly 'stillscan-keep': CustomEvent<PageDetail>;
  /** `<stillscan-review>`: take this page again. */
  readonly 'stillscan-retake': CustomEvent<PageDetail>;
  /** `<stillscan-review>`: open the corner editor. */
  readonly 'stillscan-edit-corners': CustomEvent<PageDetail>;
  /** `<stillscan-corner-editor>`: the page was straightened with the new corners. */
  readonly 'stillscan-corners-applied': CustomEvent<PageDetail>;
  /** `<stillscan-corner-editor>`: leave without a change. */
  readonly 'stillscan-back': CustomEvent<undefined>;
  /** `<stillscan-pages>`: look at this page again. */
  readonly 'stillscan-open-page': CustomEvent<PageDetail>;
  /** `<stillscan-pages>`: scan another page. */
  readonly 'stillscan-add-page': CustomEvent<undefined>;
  /** `<stillscan-pages>`: all pages are there. */
  readonly 'stillscan-done': CustomEvent<undefined>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-empty-interface, @typescript-eslint/no-empty-object-type
  interface HTMLElementEventMap extends StillscanEventMap {}
}
