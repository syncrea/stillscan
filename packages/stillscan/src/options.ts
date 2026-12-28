import type {
  CaptureOrigin,
  CaptureSettings,
  Enhancement,
  ErrorCode,
  Misalignment,
  ModelDefinition,
  Size,
  Stages,
} from '@stillscan/core';
import type { SessionSettingsOverrides } from '@stillscan/session';

/** What the camera is asked for and what is accepted. */
export interface CameraSettings {
  /**
   * Size to ask for, as the sensor lies: width is the long side, also on an
   * upright phone. The camera grants the closest it has.
   * @defaultValue `{ width: 4096, height: 3072 }`
   */
  readonly idealSize?: Size;
  /**
   * Starting fails with `resolution-too-low` when the short side has fewer
   * pixels.
   * @defaultValue `1080`
   */
  readonly minShortSide?: number;
}

/**
 * One piece of work on the live picture. The steps of one worker share a
 * thread, so the time of one that waits in between holds some of the others.
 */
export interface CaptureStep {
  /**
   * `detect` finds the page, `look` is everything that happens to a new frame,
   * and `score` its part that measures the sharpness. `open` starts a stack,
   * `align` and `merge` add a frame to it, `read` takes the picture out.
   */
  readonly step:
    'detect' | 'look' | 'score' | 'open' | 'align' | 'merge' | 'read';
  /** Who did it: the `finder` runs the model, the `maker` does all the rest. */
  readonly worker: 'finder' | 'maker';
  /** Milliseconds from the shutter. Negative for what was done before. */
  readonly start: number;
  /** In milliseconds, with everything it waited for. */
  readonly duration: number;
  /** Only for `score`: the sharper the frame, the higher. */
  readonly sharpness?: number;
  /** Only for `score`: mean brightness of the page, 0 to 1. */
  readonly brightness?: number;
  /** Only for `score`: noise of this one frame, in the unit of `CaptureSettings.noiseTarget`. */
  readonly noise?: number;
  /** Only for `align`: why the frame could not be merged. Missing when it could. */
  readonly misalignment?: Misalignment;
}

/**
 * The light a picture was taken in. A phone removes noise before anybody sees
 * the frame, so a dark one can measure clean and still be smeared.
 */
export interface CaptureLight {
  /** Noise of a single frame, in the unit of `CaptureSettings.noiseTarget`. */
  readonly noise?: number;
  /** Mean brightness of the page, 0 to 1. */
  readonly brightness?: number;
  /** The camera's sensitivity, if the browser tells it. Not to be relied on: the first measured phone always said 100. */
  readonly iso?: number;
  /** The camera's exposure time in milliseconds, with the same doubt. */
  readonly exposureTime?: number;
}

/** How a file got to the phone. */
export interface DownloadTiming {
  /** From asking for the file until all of it is there. */
  readonly milliseconds: number;
  /** Size of the file itself. */
  readonly bytes: number;
  /** What went over the network: less with compression, 0 from the cache. Left out when the browser does not tell. */
  readonly transferred?: number;
}

/** Something worth knowing for a developer's log. Times are in milliseconds. */
export type ScannerDiagnostic =
  /** The model and the ONNX Runtime are loaded and warm. */
  | {
      readonly type: 'model-loaded';
      /** Altogether. */
      readonly milliseconds: number;
      /** The two files load at the same time. */
      readonly modelFile: DownloadTiming;
      readonly wasmFile: DownloadTiming;
      /** The browser compiles the ONNX Runtime. */
      readonly compile: number;
      /** The runtime reads the model. */
      readonly session: number;
      /** The first run is slow and happens before any picture. */
      readonly firstRun: number;
    }
  /** A live picture was searched for a page. */
  | {
      readonly type: 'detection';
      readonly found: boolean;
      /** In the worker. */
      readonly milliseconds: number;
      /** From handing over the frame to having the result, with all waiting. */
      readonly roundTrip: number;
    }
  /** A picture was taken and made into a page. */
  | {
      readonly type: 'capture';
      /** By itself, or with `capture()`. */
      readonly trigger: 'auto' | 'manual';
      /** How the picture came about. */
      readonly origin: CaptureOrigin;
      /** Frames that were looked at, used or not. */
      readonly framesSeen: number;
      /** The light it was taken in, as far as it is known. */
      readonly light: CaptureLight;
      /**
       * From the first frame that showed the page at rest to the shutter.
       * Together with `taken` it is how long a person held still. Left out
       * when no page was in view.
       */
      readonly held?: number;
      /** From the shutter to the moment the picture was taken. From then on the phone may move. */
      readonly taken: number;
      /** From the shutter to the finished page. */
      readonly total: number;
      readonly steps: PictureTimings & {
        /** Waiting for frames and reading the stack. */
        readonly collect: number;
      };
      /** What the workers did for this page until the picture was read, one entry per frame and step, by the time it began. */
      readonly timeline: readonly CaptureStep[];
    }
  /** A page was made of a photo, or made again with other corners or another look. */
  | {
      readonly type: 'import' | 'corners' | 'enhancement';
      readonly total: number;
      readonly steps: PictureTimings;
    }
  /** A page was written to a file. */
  | {
      readonly type: 'export';
      readonly total: number;
      readonly byteSize: number;
    }
  /** Memory the pages take, after the pages that are not in use were packed. */
  | { readonly type: 'memory'; readonly pageBytes: number }
  /** Something failed and the scanner found a way around it, or returned the code elsewhere. */
  | {
      readonly type: 'problem';
      readonly step: string;
      readonly code?: ErrorCode;
      readonly detail?: string;
    };

/** How long each step of a page image took in the worker. A step that did not run is missing. */
export interface PictureTimings {
  /** Finding the page in the final picture. */
  readonly detect?: number;
  /** Straightening. */
  readonly rectify?: number;
  /** Giving it its look. */
  readonly enhance?: number;
}

/** What a scanner is made with. Only `model` is required. */
export interface ScannerOptions {
  /** The page detection model, for example `docaligner()` of `@syncrea/stillscan-model-docaligner`. */
  readonly model: ModelDefinition;
  /**
   * Where the ONNX Runtime's WASM file is, absolute or relative to the page.
   * By default next to the SDK's own file, which most bundlers take care of.
   * It has to be the file that comes with this version of the SDK.
   */
  readonly wasmUrl?: string | URL;
  /**
   * Where the app hosts `@syncrea/stillscan/worker`. Only needed when a
   * content security policy forbids `blob:` workers.
   */
  readonly workerUrl?: string | URL;
  /** Which resolution to ask for, and the least to accept. */
  readonly camera?: CameraSettings;
  /** How a picture is taken: stacking, noise target, time limit, memory. */
  readonly capture?: Partial<CaptureSettings>;
  /** When hints show and when a capture starts by itself. */
  readonly session?: SessionSettingsOverrides;
  /**
   * The look of new pages.
   * @defaultValue `{ preset: 'colour' }`
   */
  readonly enhancement?: Enhancement;
  /**
   * Whether a steady page is captured by itself.
   * @defaultValue `true`
   */
  readonly isAutoCaptureEnabled?: boolean;
  /**
   * Replaces steps of the pipeline. The built-in steps run in the worker, but
   * a function cannot be sent there, so a replacement runs on the page: it
   * blocks the page while it computes, and it gets copies of the frames (up
   * to 50 MB each at the largest camera size). `detect` is cheap to replace,
   * because a camera frame is copied without its pixels.
   */
  readonly stages?: Partial<Stages>;
  /** Gets timings and problems. It is for logs and measurements; nothing depends on it. */
  readonly onDiagnostic?: (diagnostic: ScannerDiagnostic) => void;
}
