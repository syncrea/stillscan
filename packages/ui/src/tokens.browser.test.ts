import { contrastRatio } from './testing/contrast';
import { createStillScanner, findButton, mount } from './testing';

const colours = (
  element: HTMLElement,
  selector: string,
): { readonly background: string; readonly text: string } => {
  const style = getComputedStyle(
    element.shadowRoot?.querySelector(selector) as Element,
  );
  return { background: style.backgroundColor, text: style.color };
};

describe('design tokens', () => {
  it('derives everything from a brand colour set further up', async () => {
    const element = await mount('stillscan-scanner', {
      scanner: createStillScanner(),
      theme: 'light',
    });
    await findButton('Start camera');
    const before = {
      start: colours(element, 'section'),
      surface: getComputedStyle(element).backgroundColor,
      text: getComputedStyle(element).color,
    };
    document.body.style.setProperty('--stillscan-brand', '#ffd400');
    const after = {
      start: colours(element, 'section'),
      surface: getComputedStyle(element).backgroundColor,
      text: getComputedStyle(element).color,
    };
    document.body.style.removeProperty('--stillscan-brand');
    expect(after.start.background).toBe('rgb(255, 212, 0)');
    expect(after.start.text).not.toBe(before.start.text);
    expect(after.surface).not.toBe(before.surface);
    expect(after.text).not.toBe(before.text);
  });

  it.each(['#2438e8', '#1f7a5c', '#ff5b35', '#ffd400', '#777777', '#e00000'])(
    'keeps text readable on %s',
    async (brand) => {
      for (const theme of ['light', 'dark'] as const) {
        const element = await mount('stillscan-pages', {
          scanner: createStillScanner(),
          theme,
        });
        element.style.setProperty('--stillscan-brand', brand);
        const button = colours(element, '.main');
        expect(
          contrastRatio(button.text, button.background),
        ).toBeGreaterThanOrEqual(4.5);
        const surface = getComputedStyle(element).backgroundColor;
        expect(
          contrastRatio(colours(element, '.add').text, surface),
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});
