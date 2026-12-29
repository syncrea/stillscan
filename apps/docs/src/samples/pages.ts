import type { PageRotation, Quad, Scanner } from '@syncrea/stillscan';

declare const scanner: Scanner;
declare const file: File;
declare const pageId: string;
declare const quad: Quad;
declare const showPages: (ids: readonly string[]) => void;
declare const showEditor: (photo: Blob, corners: Quad) => void;
declare const reviewPage: (id: string) => Promise<void>;
declare const askForCorners: () => void;
declare const button: HTMLButtonElement;

// #region pages
scanner.subscribe(({ pages }) => {
  showPages(pages.map(({ id }) => id));
});

scanner.movePage(pageId, 0); // to the front
scanner.removePage(pageId);
scanner.clearPages();
// #endregion

// #region retake
scanner.setRetake(pageId); // the next picture replaces this page
// #endregion

// #region retake-now
await scanner.capture({ replacePageId: pageId });
// #endregion

// #region review
scanner.pause(); // the live picture goes on, but nothing is captured
await reviewPage(pageId);
scanner.resume();
// #endregion

// #region import
const imported = await scanner.importImage(file);

if (imported.success && !imported.value.isDetected) {
  askForCorners(); // no page was found, so this is the whole photo
}
// #endregion

// #region rotate
button.addEventListener('click', async () => {
  const page = scanner.snapshot.pages.find(({ id }) => id === pageId);
  if (page) {
    const next = ((page.rotation + 90) % 360) as PageRotation;
    await scanner.setRotation(pageId, next);
  }
});
// #endregion

// #region corners
const page = scanner.snapshot.pages.find(({ id }) => id === pageId);
const photo = await scanner.exportSource(pageId, { maxLongSide: 1600 });

if (page && photo.success) {
  showEditor(photo.value, page.quad);
}

// When the person is done, with corners in pixels of page.sourceSize:
const corrected = await scanner.setCorners(pageId, quad);
// #endregion

export { corrected };
