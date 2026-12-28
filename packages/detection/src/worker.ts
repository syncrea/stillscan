/** The page detector, for the worker: it brings the ONNX Runtime along. */
export {
  createDetector,
  type Detector,
  type DetectorOptions,
} from './detector';
export { refineQuad } from './refine';
