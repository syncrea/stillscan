/**
 * What `docaligner()` returns: a `ModelDefinition` of `@syncrea/stillscan`
 * with this model's choices filled in. Plain data, so it can go to a worker.
 */
export interface DocalignerModel {
  readonly name: string;
  readonly version: string;
  readonly format: 'onnx';
  /** The only address the model is loaded from. */
  readonly url: string;
  readonly licence: { readonly spdx: string; readonly notice: string };
  readonly input: {
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly layout: 'nchw';
    readonly channelOrder: 'bgr';
    readonly dataType: 'float32';
    readonly resize: 'stretch';
    readonly scale: number;
  };
  readonly output: {
    readonly type: 'corner-heatmaps';
    readonly name: string;
    readonly threshold: number;
  };
}
