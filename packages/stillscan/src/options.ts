import type {
  CaptureOrigin,
  CaptureSettings,
  Enhancement,
  ErrorCode,
  Misalignment,
  ModelDefinition,
  Rect,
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
  /**
   * The longest exposure of a frame, in milliseconds. A shorter one blurs less
   * when the hand moves, and has more noise, which merging frames removes. The
   * scanner makes up for the lost light with the ISO and follows the light. In
   * dim light, where the ISO is not enough, it exposes longer than this. It
   * needs a browser that offers a manual exposure mode, exposure time and ISO
   * to the page. Safari does not today. Without them nothing changes.
   * Multiples of 10 suit lamps on 50 Hz mains.
   *
   * Left out, the camera decides by itself.
   */
  readonly maxExposureTime?: number;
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
  /** Only for `score`: how far the page moved while this frame was exposed, see `FrameScore.blur`. */
  readonly blur?: number;
  /** Only for `align`: why the frame could not be merged. Missing when it could. */
  readonly misalignment?: Misalignment;
  /**
   * Only for `align`: which parts of the camera's picture were laid over each
   * other, the one of the reference first. Parts that hardly overlap cannot fit.
   */
  readonly parts?: readonly [reference: Rect, frame: Rect];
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
  /**
   * `manual` when the scanner set the exposure because of
   * `CameraSettings.maxExposureTime`. In `automatic` mode nobody knows time and
   * ISO: what browsers tell then is out of date.
   */
  readonly exposureMode: 'automatic' | 'manual';
  /** The ISO that was set. Only in `manual` mode. */
  readonly iso?: number;
  /** The exposure time that was set, in milliseconds. Only in `manual` mode. In dim light it can be longer than the limit. */
  readonly exposureTime?: number;
  /**
   * Whether the picture was seen to follow what was set. Only in `manual`
   * mode. The scanner makes sure after the first page, when it disturbs nobody.
   */
  readonly isConfirmed?: boolean;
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
  /** The scanner changed the exposure because of `CameraSettings.maxExposureTime`. */
  | {
      readonly type: 'exposure';
      readonly mode: 'automatic' | 'manual';
      /** In milliseconds. Only in `manual` mode, like `iso`. */
      readonly exposureTime?: number;
      readonly iso?: number;
      /** Whether the picture was seen to follow the settings. Only in `manual` mode. */
      readonly isConfirmed?: boolean;
      /** The light measured before, as a share of the wanted light. Left out when nothing was compared. */
      readonly light?: number;
    }
  /**
   * The exposure cannot be limited on this camera and stays automatic, until
   * another scanner is made. `refused`: the camera did not take the settings.
   * `no-effect`: it took them, but the picture did not change.
   */
  | {
      readonly type: 'exposure-given-up';
      readonly reason: 'refused' | 'no-effect';
      readonly detail?: string;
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
      /** How bright the page was on its way from the picture to the finished page. */
      readonly brightness?: PageBrightness;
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
  /**
   * The phone took the graphics context away, mostly for want of memory. The
   * scanner gets a new one and works with less from now on, as with
   * `ScannerOptions.memory` set to `low`.
   */
  | {
      readonly type: 'graphics-lost';
      /** How often it happened to this scanner. */
      readonly count: number;
    }
  /**
   * The camera was opened again by itself. `no-picture`: none came for 3
   * seconds after an interruption. `black-pictures`: the browser had lost what
   * was in them.
   */
  | {
      readonly type: 'camera-restarted';
      readonly reason: 'no-picture' | 'black-pictures';
    }
  /**
   * It was found out how the browser's frames lie. Safari on iPhones hands
   * them out as the sensor has them and does not say so, so they are compared
   * with what the video shows. Comes after every start and whenever the phone
   * was turned. Browsers that turn their frames themselves are not checked.
   */
  | {
      readonly type: 'frames-turned';
      /** Degrees clockwise that make a frame upright. */
      readonly turn: 0 | 90 | 180 | 270;
      /** How much a frame differs from the video when it is turned like this, in steps of brightness from 0 to 255. */
      readonly difference: number;
      /** The same for the next best way. The clearer it is, the larger. */
      readonly otherDifference: number;
    }
  /**
   * Looking for the page takes this phone long. From now on the scanner works
   * as with `ScannerOptions.memory` set to `low`, and looks less often.
   */
  | { readonly type: 'slow-phone' }
  /** Memory the pages take, after the pages that are not in use were packed. */
  | { readonly type: 'memory'; readonly pageBytes: number }
  /** Something failed and the scanner found a way around it, or returned the code elsewhere. */
  | {
      readonly type: 'problem';
      readonly step: string;
      readonly code?: ErrorCode;
      readonly detail?: string;
    };

/**
 * Mean brightness of a page, 0 to 1, in each of its pictures. One that drops
 * to 0 on the way was lost by the browser. Left out where it is not known.
 */
export interface PageBrightness {
  /** The page in the picture it was made from. */
  readonly source?: number;
  /** Cut out and straightened. */
  readonly straightened?: number;
  /** With its look. */
  readonly finished?: number;
}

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
  /** The page detection model, for example `pageDetector()` of `@syncrea/stillscan-model`. */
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
  /**
   * How careful to be with the phone's memory. `auto` saves nothing until the
   * phone takes the graphics context away, which is how one shows that it has
   * too little. From then on, and with `low` from the start, the scanner
   * merges no frames, holds two of them at most, and packs every page soon
   * after it was made. It also asks for pictures of about 5 megapixels when
   * the camera is opened the next time. A phone that turns out to be slow
   * keeps the full pictures and still merges when it is really dark. With
   * `high` it is treated like a fast one; only a lost graphics context still
   * counts.
   * @defaultValue `'auto'`
   */
  readonly memory?: 'auto' | 'low' | 'high';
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
