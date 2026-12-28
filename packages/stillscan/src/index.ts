/** Headless document scanner SDK for the browser. */
export { createScanner } from './create-scanner';
export {
  createFrame,
  DEFAULT_ENHANCEMENT_PRESET,
  ENHANCEMENT_PRESETS,
  HINT_CODES,
  isValidQuad,
  validateQuad,
} from '@stillscan/core';
export type {
  CaptureOrigin,
  CaptureSettings,
  CaptureStrategy,
  Enhancement,
  EnhancementParameters,
  EnhancementPreset,
  EnhancementStep,
  ErrorCode,
  ExportOptions,
  FallbackReason,
  Frame,
  FrameContent,
  FrameStack,
  HintCode,
  ModelDefinition,
  PageInfo,
  PageProportions,
  PageSource,
  Point,
  Quad,
  Result,
  ScannerError,
  Size,
  Stages,
  StopReason,
} from '@stillscan/core';
export type {
  AutoCaptureState,
  PageOutline,
  ScannerState,
  ScannerStatus,
  SessionSettingsOverrides,
} from '@stillscan/session';
export type * from './options';
export type * from './scanner';
