import { createScanner } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';

// #region log
const scanner = createScanner({
  model: pageDetector(),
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
