import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const video = document.querySelector('video')!;
const state = document.querySelector('#state')!;

const scanner = createScanner({ model: docaligner() });
scanner.subscribe(({ status, hint, pages, lastError }) => {
  state.textContent = `${status}, ${pages.length} pages, ${lastError ?? hint ?? ''}`;
});
document
  .querySelector('button')!
  .addEventListener('click', () => void scanner.start(video));
