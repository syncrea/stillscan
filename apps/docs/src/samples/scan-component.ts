import type { ScannedPage } from '@syncrea/stillscan-ui';

declare const save: (page: ScannedPage) => void;

// #region component
import '@syncrea/stillscan-ui';
import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

const scanner = createScanner({ model: pageDetector() });
const element = document.querySelector('stillscan-scanner');

if (element) {
  element.scanner = scanner;
  element.addEventListener('stillscan-complete', ({ detail }) => {
    for (const page of detail.pages) {
      save(page); // page.image is a Blob, page.info says how it came about
    }
  });
}
// #endregion

// #region dispose
scanner.dispose();
// #endregion
