// #region docaligner
import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const scanner = createScanner({ model: docaligner() });
// #endregion

export { scanner };
