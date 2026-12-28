import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

// #region log
const scanner = createScanner({
  model: docaligner(),
  onDiagnostic: (diagnostic) => {
    if (diagnostic.type === 'problem') {
      console.warn(diagnostic.step, diagnostic.code, diagnostic.detail);
    } else if (diagnostic.type === 'capture') {
      console.log(`Page after ${Math.round(diagnostic.total)} ms`);
    }
  },
});
// #endregion

export { scanner };
