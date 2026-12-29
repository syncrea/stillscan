import {
  fail,
  succeed,
  type CodedError,
  type Result,
  type Size,
} from '@stillscan/core';
import { browserEnvironment, type CameraEnvironment } from './environment';
import {
  createExposureControl,
  type CameraExposure,
  type ExposureControl,
  type ExposureEvent,
  type LightReading,
} from './exposure-control';
import {
  describeError,
  findMissingSupport,
  toOpenFailure,
  type OpenFailureCode,
} from './failures';
import type { PictureSource } from './picture-source';
import {
  applyExposure,
  applyTorch,
  backToAutomatic,
  exposureLimits,
  keepFocusing,
  supportsTorch,
  toldExposureTime,
} from './track';
import type { FoundTurn } from './turn';
import { createTurnFinder } from './turn-finder';
import { createVideoSource, videoSize } from './video-source';

/**
 * What the camera is asked for. It grants the closest size it has. 4:3 rather
 * than 16:9, because a sheet of paper fills it better: on the measured phone
 * an A4 page gets a third more pixels per side than in a 4K picture
 * (docs/device-lab.md). Cameras without such a mode grant 4K or 1080p.
 */
export const DEFAULT_IDEAL_SIZE: Size = { width: 4096, height: 3072 };

/** How long to wait for a picture after an interruption before the camera is opened again, in milliseconds. */
const PICTURE_PATIENCE = 3000;

/** So often a camera is opened again within `RENEWAL_PERIOD` milliseconds. After that it counts as ended. */
const MAX_RENEWALS = 3;
const RENEWAL_PERIOD = 60_000;

/**
 * Why a camera was opened again: no picture came after an interruption, or
 * the pictures were black.
 */
export type RenewalReason = 'no-picture' | 'black-pictures';

/** Smallest accepted short side, in pixels. */
export const DEFAULT_MIN_SHORT_SIDE = 1080;

export interface CameraOptions {
  /** Shows the live picture. The camera sets its `srcObject`, `muted` and `playsInline`. */
  readonly video: HTMLVideoElement;
  /** Size to ask for, as the sensor lies: width is the long side, also on an upright phone. */
  readonly idealSize?: Size | (() => Size);
  readonly minShortSide?: number;
  /**
   * The longest exposure of a frame, in milliseconds, so that a moving hand
   * blurs less. Automatic mode decides without it, and on cameras that do not
   * let a page set time and ISO. It needs `measureLight`.
   */
  readonly maxExposureTime?: number;
  /** The exposure was changed because of `maxExposureTime`, or it is automatic for good. */
  readonly onExposure?: (event: ExposureEvent) => void;
  /** The camera ended by itself, for example because the system took it away. It can be started again. */
  readonly onEnded?: (error: CodedError<'camera-ended'>) => void;
  /** The picture got another size while running, for example because the phone was turned. */
  readonly onSizeChange?: (size: Size) => void;
  /** The camera was opened again because of a fault. Its light is off now. */
  readonly onRenewed?: (reason: RenewalReason) => void;
  /** It was found out how the browser's frames lie compared to the video. Only where the browser may hide it. */
  readonly onTurnFound?: (found: FoundTurn) => void;
  /** For tests. */
  readonly environment?: CameraEnvironment;
}

/** A camera the person can choose. */
export interface CameraDevice {
  readonly deviceId: string;
  /** The browser's name for it, translated and not always helpful. Only for showing. */
  readonly label: string;
}

/** What a started camera delivers. */
export interface CameraInfo {
  /** Size of the live picture, as shown. On an upright phone it is taller than wide. */
  readonly size: Size;
  readonly deviceId: string | undefined;
}

export type StartFailureCode =
  | OpenFailureCode
  | 'resolution-too-low'
  /** `stop()`, another `start()` or a switch came in between. */
  | 'aborted';

export interface Camera extends PictureSource {
  readonly isRunning: boolean;
  /**
   * Opens the rear camera, or the given one, and asks for permission if
   * needed. Starting again replaces the running camera.
   */
  start(deviceId?: string): Promise<Result<CameraInfo, StartFailureCode>>;
  /**
   * Continues with another camera. Phones open one camera at a time, so the
   * old one is released first. If the new one fails, no camera is running.
   */
  switchTo(deviceId: string): Promise<Result<CameraInfo, StartFailureCode>>;
  /** The available cameras. Empty until the person has given permission. */
  listDevices(): Promise<readonly CameraDevice[]>;
  /** Whether the running camera has a light. Can turn true a moment after the start. */
  hasTorch(): boolean;
  /** Turns the light on or off. A newly started camera has it off. */
  setTorch(
    isOn: boolean,
  ): Promise<Result<boolean, 'not-running' | 'camera-unsupported'>>;
  /** What is set right now. */
  exposure(): CameraExposure;
  /** Takes in how bright a live picture is. The exposure limit follows the light with it. */
  measureLight(reading: LightReading): void;
  /** Keeps the exposure as it is for a picture that is about to be taken, until the next `measureLight`. */
  settleExposure(): void;
  /** Frames from this time on, by `performance.now()`, show the exposure that is set. */
  exposureValidFrom(): number;
  /** The brightness is changing because of the exposure limit, or about to. */
  isExposureChanging(): boolean;
  /**
   * Tells that the pictures are black though there was light. In Safari that
   * happens when the browser lost the memory of its pictures, and only a newly
   * opened camera helps. Elsewhere it does nothing: there it is just dark.
   */
  reportBlack(): void;
  /** Releases the camera. Calling it again does nothing. */
  stop(): void;
}

/** One start and what follows from it. Aborted when it is over, with the code as the reason. */
interface Run {
  readonly controller: AbortController;
  stream?: MediaStream;
  isLive: boolean;
  /** Ends what listens to the current track. */
  trackEvents?: AbortController;
  /** When the camera was opened again, by `performance.now()`. */
  renewals: readonly number[];
  isRenewing: boolean;
}

const videoConstraints = (
  { width, height }: Size,
  deviceId: string | undefined,
): MediaTrackConstraints => ({
  ...(deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: 'environment' } }),
  width: { ideal: width },
  height: { ideal: height },
});

const release = (stream: MediaStream): void =>
  stream.getTracks().forEach((track) => track.stop());

const whenAborted = (signal: AbortSignal): Promise<'aborted'> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve('aborted');
    } else {
      signal.addEventListener('abort', () => resolve('aborted'), {
        once: true,
      });
    }
  });

/** Prepares a camera. Nothing is opened and nobody is asked before `start()`. */
export const createCamera = ({
  video,
  idealSize = DEFAULT_IDEAL_SIZE,
  minShortSide = DEFAULT_MIN_SHORT_SIDE,
  maxExposureTime,
  onExposure,
  onEnded,
  onSizeChange,
  onRenewed,
  onTurnFound,
  environment = browserEnvironment(),
}: CameraOptions): Camera => {
  let current: Run | undefined;
  const turns = createTurnFinder(environment, onTurnFound);
  /** Settles when no request for a camera is open any more. */
  let lastRequest: Promise<unknown> = Promise.resolve();

  const liveRun = (): Run | undefined =>
    current?.isLive ? current : undefined;

  const liveTrack = (): MediaStreamTrack | undefined =>
    liveRun()?.stream?.getVideoTracks()[0];

  /** The last change of settings. A late one must not undo a newer one. */
  let lastSetting: Promise<unknown> | undefined;
  /** One after the other, but at once when nothing is under way: a camera about to be released does not wait. */
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const result = lastSetting ? lastSetting.then(work, work) : work();
    const mine = result
      .catch(() => undefined)
      .then(() => {
        if (lastSetting === mine) {
          lastSetting = undefined;
        }
      });
    lastSetting = mine;
    return result;
  };

  /** One per camera: whether it follows the settings is remembered across starts. */
  const controls = new Map<string, ExposureControl>();
  const exposureControl = (): ExposureControl | undefined => {
    const track = liveTrack();
    if (!track || !(maxExposureTime !== undefined && maxExposureTime > 0)) {
      return undefined;
    }
    const id = track.getSettings().deviceId ?? '';
    const known = controls.get(id);
    if (known) {
      return known;
    }
    const withTrack = async (
      work: (track: MediaStreamTrack) => Promise<unknown>,
    ): Promise<void> => {
      const running = liveTrack();
      await (running && inOrder(() => work(running)));
    };
    const control = createExposureControl({
      maxTime: maxExposureTime,
      onEvent: (event) => onExposure?.(event),
      port: {
        limits: () => {
          const running = liveTrack();
          return running && exposureLimits(running);
        },
        toldTime: () => {
          const running = liveTrack();
          return running && toldExposureTime(running);
        },
        set: (exposure) =>
          withTrack((running) => applyExposure(running, exposure)),
        setAutomatic: () => withTrack(backToAutomatic),
      },
    });
    controls.set(id, control);
    return control;
  };

  const endRun = (reason: 'aborted' | 'camera-ended'): void => {
    const run = current;
    if (!run) {
      return;
    }
    exposureControl()?.suspend();
    current = undefined;
    run.isLive = false;
    run.trackEvents?.abort();
    if (run.stream) {
      release(run.stream);
      video.srcObject = null;
    }
    run.controller.abort(reason);
  };

  /** One request at a time: phones refuse a second camera while the first is still opening. */
  const requestStream = (
    mediaDevices: NonNullable<CameraEnvironment['mediaDevices']>,
    deviceId: string | undefined,
    signal: AbortSignal,
  ): Promise<Result<MediaStream, OpenFailureCode | 'aborted'>> => {
    const before = lastRequest;
    const request = async (): Promise<
      Result<MediaStream, OpenFailureCode | 'aborted'>
    > => {
      await before;
      if (signal.aborted) {
        return fail('aborted');
      }
      try {
        const stream = await mediaDevices.getUserMedia({
          audio: false,
          video: videoConstraints(
            typeof idealSize === 'function' ? idealSize() : idealSize,
            deviceId,
          ),
        });
        if (signal.aborted) {
          release(stream);
          return fail('aborted');
        }
        return succeed(stream);
      } catch (error) {
        return toOpenFailure(error);
      }
    };
    const result = request();
    lastRequest = result;
    return result;
  };

  const loseCamera = (): void => {
    endRun('camera-ended');
    onEnded?.({ code: 'camera-ended' });
  };

  /** Waits for a picture after an interruption, and opens the camera again when none comes. */
  const expectPicture = (run: Run): void => {
    const { signal } = run.controller;
    const { stream } = run;
    const end = (): void => {
      clearTimeout(timer);
      video.cancelVideoFrameCallback(handle);
      signal.removeEventListener('abort', end);
    };
    const handle = video.requestVideoFrameCallback(end);
    const timer = setTimeout(() => {
      end();
      // A muted camera is with another app. It tells when it is back.
      if (
        run.stream === stream &&
        environment.isInView(video) &&
        stream?.getVideoTracks()[0].muted === false
      ) {
        void renew(run, 'no-picture');
      }
    }, PICTURE_PATIENCE);
    signal.addEventListener('abort', end);
  };

  const resume = async (run: Run): Promise<void> => {
    if (run.isRenewing) {
      return;
    }
    // A phone can end the camera of a hidden page without an event.
    if (run.stream?.getVideoTracks()[0].readyState === 'ended') {
      loseCamera();
      return;
    }
    expectPicture(run);
    try {
      await video.play();
    } catch {
      // Stopped meanwhile, or hidden again. The next return to the page tries once more.
    }
  };

  /** Follows a camera's track until it is released. */
  const observeTrack = (run: Run, track: MediaStreamTrack): void => {
    const events = new AbortController();
    run.trackEvents = events;
    const { signal } = events;
    track.addEventListener('ended', loseCamera, { signal });
    // iOS mutes the camera and pauses the video while the page is in the background.
    track.addEventListener('unmute', () => void resume(run), { signal });
  };

  /** Follows a live camera until its run is over. */
  const observe = (run: Run, granted: Size): void => {
    const { signal } = run.controller;
    let size = granted;
    environment.onPageVisible(() => {
      turns.doubt();
      void resume(run);
      exposureControl()?.restart();
    }, signal);
    environment.onScreenTurned(turns.doubt, signal);
    environment.onPageHidden(() => exposureControl()?.suspend(), signal);
    video.addEventListener(
      'resize',
      () => {
        const next = videoSize(video);
        if (
          next &&
          (next.width !== size.width || next.height !== size.height)
        ) {
          size = next;
          exposureControl()?.restart();
          onSizeChange?.(next);
        }
      },
      { signal },
    );
  };

  /** Opens the same camera again without ending the run. */
  const renew = async (run: Run, reason: RenewalReason): Promise<void> => {
    const { mediaDevices } = environment;
    if (!run.isLive || run.isRenewing || !mediaDevices || !run.stream) {
      return;
    }
    const now = performance.now();
    run.renewals = run.renewals.filter((time) => now - time < RENEWAL_PERIOD);
    if (run.renewals.length >= MAX_RENEWALS) {
      loseCamera();
      return;
    }
    run.renewals = [...run.renewals, now];
    run.isRenewing = true;
    const { signal } = run.controller;
    const { deviceId } = run.stream.getVideoTracks()[0].getSettings();
    exposureControl()?.suspend();
    run.trackEvents?.abort();
    release(run.stream);
    const opened = await requestStream(mediaDevices, deviceId, signal);
    // When the run ended meanwhile, the request has released the stream.
    if (signal.aborted) {
      return;
    }
    run.isRenewing = false;
    if (!opened.success) {
      loseCamera();
      return;
    }
    const [track] = opened.value.getVideoTracks();
    run.stream = opened.value;
    observeTrack(run, track);
    turns.doubt();
    video.srcObject = opened.value;
    void inOrder(() => keepFocusing(track));
    exposureControl()?.restart();
    onRenewed?.(reason);
    await resume(run);
  };

  const start = async (
    deviceId?: string,
  ): Promise<Result<CameraInfo, StartFailureCode>> => {
    endRun('aborted');
    const missing = findMissingSupport(environment);
    if (missing || !environment.mediaDevices) {
      return missing ?? fail('camera-unsupported');
    }
    const run: Run = {
      controller: new AbortController(),
      isLive: false,
      renewals: [],
      isRenewing: false,
    };
    const { signal } = run.controller;
    current = run;
    const aborted = whenAborted(signal);

    // Not waiting for an open permission question once nobody needs the answer.
    const opened = await Promise.race([
      requestStream(environment.mediaDevices, deviceId, signal),
      aborted,
    ]);
    if (opened === 'aborted' || signal.aborted) {
      return fail('aborted');
    }
    if (!opened.success) {
      endRun('aborted');
      return opened;
    }
    const stream = opened.value;
    run.stream = stream;
    const [track] = stream.getVideoTracks();

    // iOS plays a camera inside the page only with these two.
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    try {
      await Promise.race([video.play(), aborted]);
    } catch (error) {
      if (!signal.aborted) {
        endRun('aborted');
        return fail(
          'camera-unsupported',
          `play() failed: ${describeError(error)}`,
        );
      }
    }
    if (signal.aborted) {
      return fail('aborted');
    }
    // The video, not the track's settings: only it knows how the phone is held.
    const size = videoSize(video);
    if (!size || track.readyState === 'ended') {
      endRun('aborted');
      return fail('camera-in-use', 'the camera delivered no picture');
    }
    if (Math.min(size.width, size.height) < minShortSide) {
      endRun('aborted');
      return {
        success: false,
        error: { code: 'resolution-too-low', granted: size },
      };
    }
    turns.doubt();
    run.isLive = true;
    observeTrack(run, track);
    observe(run, size);
    void inOrder(() => keepFocusing(track));
    exposureControl()?.restart();
    return succeed({ size, deviceId: track.getSettings().deviceId });
  };

  const source = createVideoSource({
    video,
    environment,
    currentRun: () => liveRun()?.controller.signal,
    turns,
    onMissing: (milliseconds) => {
      const run = liveRun();
      if (run && milliseconds >= PICTURE_PATIENCE) {
        void renew(run, 'no-picture');
      }
    },
  });

  return {
    get isRunning() {
      return liveRun() !== undefined;
    },
    get size() {
      return source.size;
    },
    watch: source.watch,
    burst: source.burst,
    start,
    switchTo: start,
    listDevices: async () => {
      const devices =
        (await environment.mediaDevices?.enumerateDevices()) ?? [];
      return devices
        .filter(
          ({ kind, deviceId }) => kind === 'videoinput' && deviceId !== '',
        )
        .map(({ deviceId, label }) => ({ deviceId, label }));
    },
    hasTorch: () => {
      const track = liveTrack();
      return track !== undefined && supportsTorch(track);
    },
    setTorch: async (isOn) => {
      const track = liveTrack();
      if (!track) {
        return fail('not-running');
      }
      const result = await inOrder(() => applyTorch(track, isOn));
      if (result.success && track === liveTrack()) {
        exposureControl()?.restart();
      }
      return result;
    },
    exposure: () => exposureControl()?.exposure() ?? { mode: 'automatic' },
    measureLight: (reading) => exposureControl()?.measure(reading),
    settleExposure: () => exposureControl()?.settle(),
    exposureValidFrom: () => exposureControl()?.validFrom() ?? -Infinity,
    isExposureChanging: () => exposureControl()?.isChanging() ?? false,
    reportBlack: () => {
      const run = liveRun();
      if (run && environment.isWebKit) {
        void renew(run, 'black-pictures');
      }
    },
    stop: () => endRun('aborted'),
  };
};
