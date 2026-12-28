/** Headless document scanner SDK for the browser. */
export {
  DEFAULT_ENHANCEMENT_PRESET,
  ENHANCEMENT_PRESETS,
  HINT_CODES,
} from '@stillscan/core';
export type {
  CaptureOrigin,
  Enhancement,
  EnhancementParameters,
  EnhancementPreset,
  EnhancementStep,
  ErrorCode,
  ExportOptions,
  FallbackReason,
  HintCode,
  ModelDefinition,
  PageInfo,
  Point,
  Quad,
  Result,
  ScannerError,
  Size,
} from '@stillscan/core';
export type {
  AutoCaptureState,
  PageOutline,
  ScannerState,
  ScannerStatus,
} from '@stillscan/session';
export type * from './scanner';
