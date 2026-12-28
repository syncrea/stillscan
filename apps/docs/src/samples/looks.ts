import type { Scanner } from '@syncrea/stillscan';

declare const scanner: Scanner;
declare const pageId: string;

// #region preset
await scanner.setEnhancement(pageId, { preset: 'black-white' });
// #endregion

// #region parameters
await scanner.setEnhancement(pageId, {
  preset: 'grey',
  parameters: { contrast: 0.6, sharpen: 0.2 },
});
// #endregion

// #region steps
await scanner.setEnhancement(pageId, {
  steps: [
    { type: 'even-light', strength: 0.7, radius: 0.012 },
    { type: 'white-balance', strength: 1 },
  ],
});
// #endregion

// #region export
const file = await scanner.exportPage(pageId, {
  format: 'jpeg',
  quality: 0.85,
  maxLongSide: 2400,
});
// #endregion

// #region webp
const small = await scanner.exportPage(pageId, { format: 'webp' });
const written =
  !small.success && small.error.code === 'export-failed'
    ? await scanner.exportPage(pageId, { format: 'jpeg' })
    : small;
// #endregion

export { file, written };
