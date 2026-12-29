import axe from 'axe-core';
import {
  click,
  createSlowlyProcessingScanner,
  createStillScanner,
  eventually,
  findButton,
  findText,
  mount,
  openCamera,
} from './testing';

const problems = async (): Promise<readonly string[]> => {
  const { violations } = await axe.run(document.body, {
    // The test page is not a document of its own.
    rules: { region: { enabled: false } },
    resultTypes: ['violations'],
  });
  return violations.flatMap(({ id, nodes }) =>
    nodes.map(({ target, failureSummary }) =>
      [id, target.join(' '), failureSummary].join(': '),
    ),
  );
};

describe('accessibility', () => {
  it.each(['light', 'dark'] as const)(
    'finds nothing to complain about on any screen in the %s look',
    async (theme) => {
      const scanner = createStillScanner();
      await mount('stillscan-scanner', { scanner, theme });
      const check = async (screen: string): Promise<void> =>
        expect(await problems(), screen).toEqual([]);

      await findButton('Start camera');
      await check('start');
      await openCamera(scanner);
      await findText('Hold still');
      await check('camera');
      scanner.failNext('capture', 'capture-failed');
      await click('Take picture');
      await findText('That picture did not work');
      await check('notice');
      await click('Take picture');
      await findButton('Keep page');
      await check('review');
      await click('Rotate page');
      await eventually(() =>
        expect(scanner.snapshot.pages[0].rotation).toBe(90),
      );
      await check('rotated page');
      await click('Corners');
      await findButton('Top left corner');
      await check('corners');
      await click('Back');
      await click('Keep page');
      await click('Finish, 1 page');
      await findButton('Done');
      await click('Move or delete page 1');
      await check('pages');
      await click('Cancel');
      await findText('Discard 1 page?');
      await check('discard');
      await click('Discard');
      scanner.failNext('start', 'camera-in-use');
      await click('Start camera');
      await findText('The camera is busy');
      await check('error');
    },
  );

  it('finds nothing to complain about while a page is made', async () => {
    const scanner = createSlowlyProcessingScanner();
    await mount('stillscan-scanner', { scanner });
    await openCamera(scanner);
    await click('Take picture');
    await findText('Picture taken. Preparing the page');
    expect(await problems()).toEqual([]);
    expect(scanner.snapshot.status).toBe('processing');
  });
});
