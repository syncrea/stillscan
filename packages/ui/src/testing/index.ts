import type { Quad, ScannerSnapshot } from '@syncrea/stillscan';
import { createSimulatedScanner, type SimulatedScanner } from '../simulated';
import '../index';

/** Shared by the browser tests. Not part of the package's entries. */

/** A page that fills most of an upright picture, as shares of it. */
export const PAGE_IN_VIEW: Quad = {
  topLeft: { x: 0.15, y: 0.19 },
  topRight: { x: 0.83, y: 0.17 },
  bottomRight: { x: 0.9, y: 0.72 },
  bottomLeft: { x: 0.09, y: 0.74 },
};

export const createStillScanner = (): SimulatedScanner =>
  createSimulatedScanner({ isPlaying: false, delay: 5 });

/** Takes a picture at once and makes its page slowly, so that this can be looked at. */
export const createSlowlyProcessingScanner = (): SimulatedScanner =>
  createSimulatedScanner({ isPlaying: false, delay: 5, processingDelay: 1500 });

/** Slow enough to do something else while it takes a picture. */
export const createSlowScanner = (): SimulatedScanner =>
  createSimulatedScanner({ isPlaying: false, delay: 400 });

/** Waits until the check passes, and fails with its last error. */
export const eventually = async (check: () => void): Promise<void> => {
  const end = performance.now() + 5000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (performance.now() > end) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  }
};

/** Everything on show, across shadow roots, in document order. */
const visibleElements = (root: ParentNode): readonly HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>('*')].flatMap((element) => [
    ...(getComputedStyle(element).visibility === 'visible' ? [element] : []),
    ...(element.shadowRoot ? visibleElements(element.shadowRoot) : []),
  ]);

const nameOf = (element: HTMLElement): string =>
  (element.getAttribute('aria-label') ?? element.textContent ?? '').trim();

export const queryButton = (name: string): HTMLButtonElement | undefined =>
  visibleElements(document.body).find(
    (element): element is HTMLButtonElement =>
      element instanceof HTMLButtonElement && nameOf(element) === name,
  );

export const findButton = async (name: string): Promise<HTMLButtonElement> => {
  await eventually(() => expect(queryButton(name), name).toBeDefined());
  return queryButton(name) as HTMLButtonElement;
};

export const click = async (name: string): Promise<void> =>
  (await findButton(name)).click();

export const visibleText = (): string =>
  visibleElements(document.body)
    .flatMap((element) => [...element.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent?.trim())
    .filter(Boolean)
    .join(' | ');

export const findText = (text: string): Promise<void> =>
  eventually(() => expect(visibleText()).toContain(text));

/** The element that has the focus, inside all shadow roots. */
export const focused = (): Element | null => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  return element;
};

type Mounted<TName extends keyof HTMLElementTagNameMap> =
  HTMLElementTagNameMap[TName];

/** Puts an element on the page at the size of a phone. */
export const mount = async <TName extends keyof HTMLElementTagNameMap>(
  name: TName,
  properties: Partial<Mounted<TName>>,
  { width = 390, height = 700 } = {},
): Promise<Mounted<TName>> => {
  const box = document.createElement('div');
  box.style.cssText = `position:relative;width:${width}px;height:${height}px`;
  const element = Object.assign(document.createElement(name), properties);
  box.append(element);
  document.body.replaceChildren(box);
  await eventually(() =>
    expect(element.shadowRoot?.childElementCount).toBeGreaterThan(0),
  );
  return element;
};

/** Opens the camera of a scanner element with a page in view. */
export const openCamera = async (
  scanner: SimulatedScanner,
  view: Partial<ScannerSnapshot> = { hint: 'hold-still' },
): Promise<void> => {
  scanner.show({ quad: PAGE_IN_VIEW, hint: view.hint });
  await click('Start camera');
  await eventually(() => expect(scanner.snapshot.status).toBe('running'));
};

/** What the live region of an element says. */
export const spoken = (element: HTMLElement): string | undefined =>
  element.shadowRoot?.querySelector('[role=status]')?.textContent?.trim();

/** Everything the live region of an element says from now on. */
export const recordSpoken = (element: HTMLElement): readonly string[] => {
  const texts: string[] = [];
  const region = element.shadowRoot?.querySelector('[role=status]') as Node;
  new MutationObserver(() => texts.push(spoken(element) ?? '')).observe(
    region,
    { characterData: true, childList: true, subtree: true },
  );
  return texts;
};

/** A scanner with pages and no element attached to it. */
export const scanPages = async (count: number): Promise<SimulatedScanner> => {
  const scanner = createStillScanner();
  scanner.show({ quad: PAGE_IN_VIEW });
  await scanner.start(document.createElement('video'));
  for (let i = 0; i < count; i++) {
    await scanner.capture();
  }
  return scanner;
};
