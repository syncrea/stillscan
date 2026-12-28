import { StillscanCornerEditor } from './corner-editor';
import { StillscanPages } from './pages';
import { StillscanReview } from './review';
import { StillscanScanner } from './scanner';
import { StillscanViewfinder } from './viewfinder';

/** The elements by name. */
export const STILLSCAN_ELEMENTS = {
  'stillscan-viewfinder': StillscanViewfinder,
  'stillscan-corner-editor': StillscanCornerEditor,
  'stillscan-review': StillscanReview,
  'stillscan-pages': StillscanPages,
  'stillscan-scanner': StillscanScanner,
} as const;

/**
 * Registers the elements. Names that are taken stay as they are, so loading
 * the package twice is harmless. Does nothing on a server.
 */
export const defineStillscanElements = (): void => {
  const registry = globalThis.customElements;
  if (!registry) {
    return;
  }
  for (const [name, element] of Object.entries(STILLSCAN_ELEMENTS)) {
    if (!registry.get(name)) {
      registry.define(name, element);
    }
  }
};

declare global {
  interface HTMLElementTagNameMap {
    'stillscan-viewfinder': StillscanViewfinder;
    'stillscan-corner-editor': StillscanCornerEditor;
    'stillscan-review': StillscanReview;
    'stillscan-pages': StillscanPages;
    'stillscan-scanner': StillscanScanner;
  }
}
