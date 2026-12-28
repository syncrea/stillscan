import type { ScannedPage } from '@syncrea/stillscan-ui';

declare const save: (page: ScannedPage) => void;

// #region component
import '@syncrea/stillscan-ui';
import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const scanner = createScanner({ model: docaligner() });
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
