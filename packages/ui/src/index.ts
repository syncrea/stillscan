/**
 * Themeable web components for scanning documents, built on
 * `@syncrea/stillscan`. Importing this registers all elements; import
 * `@syncrea/stillscan-ui/elements` to do that yourself.
 */
import { defineStillscanElements } from './define';

export * from './elements';

defineStillscanElements();
