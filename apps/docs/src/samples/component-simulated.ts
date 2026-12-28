const element = document.createElement('stillscan-scanner');

// #region simulated
import { createSimulatedScanner } from '@syncrea/stillscan-ui/simulated';

element.scanner = createSimulatedScanner();
// #endregion
