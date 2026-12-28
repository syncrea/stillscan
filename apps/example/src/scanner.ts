import type { Scanner } from '@syncrea/stillscan';
import { createSimulatedScanner } from '@syncrea/stillscan-ui/simulated';

/**
 * The one place that decides where pages come from. For real pages, replace
 * the simulated scanner with the SDK's and a model. Nothing else changes,
 * because the element only knows the `Scanner` interface.
 */
export const createExampleScanner = (): Scanner => createSimulatedScanner();
