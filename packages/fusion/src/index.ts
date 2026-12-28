/** Turns frames of a page into one clean picture: sharpness scoring, alignment and a running stack. */
export * from './align';
export { breathe } from './breathe';
export {
  createCollector,
  type CaptureProblem,
  type Collector,
  type CollectorOptions,
  type CollectorState,
} from './collector';
export { createHalfPictures, type HalfPictures } from './half';
export { createFuseStage } from './stack';
export * from './score';
