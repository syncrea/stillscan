/** Camera permission, device choice, resolution, and the live frame source. */
export * from './camera';
export type { CameraEnvironment } from './environment';
export type { OpenFailureCode } from './failures';
export * from './picture-source';
export type {
  CameraExposure,
  ExposureEvent,
  ExposureFailureReason,
  LightReading,
} from './exposure-control';
