import '@fontsource/geist-sans/latin-400.css';
import '@fontsource/geist-sans/latin-500.css';
import '@fontsource/geist-sans/latin-600.css';
import '@fontsource/nunito/latin-400.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-800.css';
import '@syncrea/stillscan-ui';
import type { ScannedPage } from '@syncrea/stillscan-ui';
import './app.css';
import './lindenhof.css';
import { createExampleScanner } from './scanner';

const find = <TElement extends Element>(selector: string): TElement => {
  const element = document.querySelector<TElement>(selector);
  if (!element) {
    throw new Error(`${selector} is missing in index.html`);
  }
  return element;
};

const dialog = find<HTMLDialogElement>('dialog');
const scanner =
  find<HTMLElementTagNameMap['stillscan-scanner']>('stillscan-scanner');
const result = find<HTMLElement>('#result');
const resultTitle = find<HTMLElement>('#result-title');

const showPages = (pages: readonly ScannedPage[]): void => {
  result.querySelectorAll('img').forEach(({ src }) => URL.revokeObjectURL(src));
  result.replaceChildren(
    ...pages.map(({ image }, i) => {
      const picture = document.createElement('img');
      picture.src = URL.createObjectURL(image);
      picture.alt = `Scanned page ${i + 1}`;
      return picture;
    }),
  );
  const size = pages.reduce((sum, { image }) => sum + image.size, 0);
  resultTitle.hidden = false;
  resultTitle.textContent = `The app received ${pages.length === 1 ? '1 page' : `${pages.length} pages`}, ${Math.round(size / 1024)} KB`;
};

scanner.scanner = createExampleScanner();
scanner.addEventListener('stillscan-complete', ({ detail }) => {
  showPages(detail.pages);
  dialog.close();
});
scanner.addEventListener('stillscan-cancel', () => dialog.close());
// Escape closes the dialog without asking the element.
dialog.addEventListener('close', () => scanner.reset());

document
  .querySelectorAll<HTMLButtonElement>('button[data-look]')
  .forEach((button) =>
    button.addEventListener('click', () => {
      scanner.className = button.dataset['look'] ?? '';
      dialog.showModal();
    }),
  );
