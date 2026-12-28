import type { Size } from './geometry';

/** How a picture becomes the model's input. */
export interface ModelInput extends Size {
  /** Name of the input. The model's first input when left out. */
  readonly name?: string;
  readonly layout: 'nchw' | 'nhwc';
  readonly channelOrder: 'rgb' | 'bgr';
  readonly dataType: 'float32' | 'float16';
  /** `stretch` ignores the proportions; `letterbox` keeps them and pads with black, centred. */
  readonly resize: 'stretch' | 'letterbox';
  /**
   * Each channel value v in 0 to 255 becomes `(v * scale - mean) / deviation`.
   * Mean and deviation follow `channelOrder` and default to 0 and 1.
   */
  readonly scale: number;
  readonly mean?: readonly [number, number, number];
  readonly deviation?: readonly [number, number, number];
}

/** One heatmap per corner, in the order top left, top right, bottom right, bottom left. */
export interface CornerHeatmapOutput {
  readonly type: 'corner-heatmaps';
  /** Name of the output. The model's first output with four dimensions when left out. */
  readonly name?: string;
  /** A corner counts as seen from this heatmap value on. */
  readonly threshold: number;
}

/** A single number that says whether there is a page at all, 0 to 1. */
export interface PagePresenceOutput {
  readonly name: string;
  readonly threshold: number;
}

/** Licence of the weights, which can differ from the licence of the code around them. */
export interface ModelLicence {
  /** SPDX identifier. */
  readonly spdx: string;
  /** What an app has to show or know, for example an attribution. */
  readonly notice?: string;
}

/**
 * Everything the SDK needs to run a page detection model. Plain data, so it
 * can be sent to the worker. The model is loaded from `url` and nowhere else.
 */
export interface ModelDefinition {
  readonly name: string;
  readonly version: string;
  readonly format: 'onnx';
  /** Absolute, or relative to the page (not to the worker). */
  readonly url: string;
  readonly licence: ModelLicence;
  readonly input: ModelInput;
  readonly output: CornerHeatmapOutput;
  /** For models that also judge whether a page is there. */
  readonly presence?: PagePresenceOutput;
}
