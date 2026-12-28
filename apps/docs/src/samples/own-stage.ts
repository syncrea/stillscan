import type { Frame, Quad } from '@syncrea/stillscan';

declare const findPage: (
  frame: Frame,
  signal: AbortSignal,
) => Promise<Quad | undefined>;

// #region detect
import { createScanner, type DetectStage } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const detect: DetectStage = async ({ frame }, { signal }) => {
  const quad = await findPage(frame, signal); // your own code
  return {
    success: true,
    value: quad ? { found: true, quad, confidence: 1 } : { found: false },
  };
};

const scanner = createScanner({ model: docaligner(), stages: { detect } });
// #endregion

export { scanner };
