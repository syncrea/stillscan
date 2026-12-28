import '@syncrea/stillscan-ui';
import type { ScannedPage } from '@syncrea/stillscan-ui';
import { createSimulatedScanner } from '@syncrea/stillscan-ui/simulated';

import {
  themeCss,
  themeHtml,
  themeTokens,
  type ThemeSettings,
} from '../lib/theme-css';

/** All tokens the editor can set, so that a reset takes them away again. */
const TOKENS = ['--stillscan-brand', '--stillscan-radius', '--stillscan-font'];

const find = <TElement extends Element>(
  root: ParentNode,
  selector: string,
): TElement => {
  const element = root.querySelector<TElement>(selector);
  if (!element) {
    throw new Error(`${selector} is missing in ThemeEditor.astro`);
  }
  return element;
};

const readSettings = (form: HTMLFormElement): ThemeSettings => {
  const data = new FormData(form);
  const look = data.get('look');
  return {
    brand: String(data.get('brand')),
    radius: Number(data.get('radius')),
    font: String(data.get('font')),
    look: look === 'light' || look === 'dark' ? look : 'system',
  };
};

const describePages = (pages: readonly ScannedPage[]): string => {
  const bytes = pages.reduce((sum, { image }) => sum + image.size, 0);
  const count = pages.length === 1 ? '1 page' : `${pages.length} pages`;
  return `The app received ${count} as JPEG, ${Math.round(bytes / 1024)} KB in total.`;
};

/** Brings the scanner in the phone to life and lets the form restyle it. */
export const initThemeEditor = (): void => {
  const root = find<HTMLElement>(document, '[data-theme-editor]');
  const element = find<HTMLElementTagNameMap['stillscan-scanner']>(
    root,
    'stillscan-scanner',
  );
  const form = find<HTMLFormElement>(root, 'form');
  const css = find<HTMLElement>(root, '[data-css]');
  const html = find<HTMLElement>(root, '[data-html]');
  const outcome = find<HTMLElement>(root, '[data-outcome]');
  const copied = find<HTMLElement>(root, '[data-copied]');

  const apply = (): void => {
    const settings = readSettings(form);
    const tokens = themeTokens(settings);
    for (const name of TOKENS) {
      element.style.setProperty(name, tokens[name] ?? null);
    }
    element.theme = settings.look === 'system' ? undefined : settings.look;
    find<HTMLOutputElement>(root, '[data-brand]').value = settings.brand;
    find<HTMLOutputElement>(root, '[data-radius]').value =
      `${settings.radius}px`;
    css.textContent = themeCss(settings);
    html.textContent = themeHtml(settings);
    copied.textContent = '';
  };

  element.scanner = createSimulatedScanner();
  element.addEventListener('stillscan-complete', ({ detail }) => {
    outcome.textContent = describePages(detail.pages);
  });
  element.addEventListener('stillscan-cancel', () => {
    outcome.textContent = 'The person cancelled. The app received nothing.';
  });

  form.addEventListener('input', apply);
  // The fields have their old values back only after the event.
  form.addEventListener('reset', () => setTimeout(apply));
  find(root, '[data-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(css.textContent ?? '');
      copied.textContent = 'Copied';
    } catch {
      // Refused, or not a secure page. The text can still be selected by hand.
      copied.textContent = 'Copying is not allowed here';
    }
  });

  root
    .querySelectorAll<HTMLButtonElement | HTMLFieldSetElement>(':disabled')
    .forEach((control) => {
      control.disabled = false;
    });
  // Browsers keep field values when a page is loaded again.
  apply();
};
