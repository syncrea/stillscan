import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

const video = document.querySelector('video')!;
const state = document.querySelector('#state')!;

const scanner = createScanner({ model: pageDetector() });
scanner.subscribe(({ status, hint, pages, lastError }) => {
  state.textContent = `${status}, ${pages.length} pages, ${lastError ?? hint ?? ''}`;
});
document
  .querySelector('button')!
  .addEventListener('click', () => void scanner.start(video));
