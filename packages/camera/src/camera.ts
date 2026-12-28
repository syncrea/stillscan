import {
  fail,
  succeed,
  type CodedError,
  type Result,
  type Size,
} from '@stillscan/core';
import { browserEnvironment, type CameraEnvironment } from './environment';
import {
  describeError,
  findMissingSupport,
  toOpenFailure,
  type OpenFailureCode,
} from './failures';
import type { PictureSource } from './picture-source';
import {
  applyTorch,
  keepFocusing,
  readExposure,
  supportsTorch,
  type Exposure,
} from './track';
import { createVideoSource, videoSize } from './video-source';

/**
 * What the camera is asked for. It grants the closest size it has. 4:3 rather
 * than 16:9, because a sheet of paper fills it better: on the measured phone
 * an A4 page gets a third more pixels per side than in a 4K picture
 * (docs/device-lab.md). Cameras without such a mode grant 4K or 1080p.
 */
export const DEFAULT_IDEAL_SIZE: Size = { width: 4096, height: 3072 };

/** Smallest accepted short side, in pixels. */
export const DEFAULT_MIN_SHORT_SIDE = 1080;

export interface CameraOptions {
  /** Shows the live picture. The camera sets its `srcObject`, `muted` and `playsInline`. */
  readonly video: HTMLVideoElement;
  /** Size to ask for, as the sensor lies: width is the long side, also on an upright phone. */
  readonly idealSize?: Size;
  readonly minShortSide?: number;
  /** The camera ended by itself, for example because the system took it away. It can be started again. */
  readonly onEnded?: (error: CodedError<'camera-ended'>) => void;
  /** The picture got another size while running, for example because the phone was turned. */
  readonly onSizeChange?: (size: Size) => void;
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
  /** Sensitivity and exposure time of the running camera. Empty where the browser does not tell. */
  exposure(): Exposure;
  /** Releases the camera. Calling it again does nothing. */
  stop(): void;
}

/** One start and what follows from it. Aborted when it is over, with the code as the reason. */
interface Run {
  readonly controller: AbortController;
  stream?: MediaStream;
  isLive: boolean;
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
  onEnded,
  onSizeChange,
  environment = browserEnvironment(),
}: CameraOptions): Camera => {
  let current: Run | undefined;
  /** Settles when no request for a camera is open any more. */
  let lastRequest: Promise<unknown> = Promise.resolve();

  const liveRun = (): Run | undefined =>
    current?.isLive ? current : undefined;

  const endRun = (reason: 'aborted' | 'camera-ended'): void => {
    const run = current;
    if (!run) {
      return;
    }
    current = undefined;
    run.isLive = false;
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
          video: videoConstraints(idealSize, deviceId),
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

  /** Follows a live camera until its run is over. */
  const observe = (run: Run, track: MediaStreamTrack, granted: Size): void => {
    const { signal } = run.controller;
    let size = granted;
    const onTrackEnded = (): void => {
      endRun('camera-ended');
      onEnded?.({ code: 'camera-ended' });
    };
    const resume = async (): Promise<void> => {
      // A phone can end the camera of a hidden page without an event.
      if (track.readyState === 'ended') {
        onTrackEnded();
        return;
      }
      try {
        await video.play();
      } catch {
        // Stopped meanwhile, or hidden again. The next return to the page tries once more.
      }
    };
    track.addEventListener('ended', onTrackEnded, { signal });
    // iOS mutes the camera and pauses the video while the page is in the background.
    track.addEventListener('unmute', () => void resume(), { signal });
    environment.onPageVisible(() => void resume(), signal);
    video.addEventListener(
      'resize',
      () => {
        const next = videoSize(video);
        if (
          next &&
          (next.width !== size.width || next.height !== size.height)
        ) {
          size = next;
          onSizeChange?.(next);
        }
      },
      { signal },
    );
  };

  const start = async (
    deviceId?: string,
  ): Promise<Result<CameraInfo, StartFailureCode>> => {
    endRun('aborted');
    const missing = findMissingSupport(environment);
    if (missing || !environment.mediaDevices) {
      return missing ?? fail('camera-unsupported');
    }
    const run: Run = { controller: new AbortController(), isLive: false };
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
    run.isLive = true;
    observe(run, track, size);
    void keepFocusing(track);
    return succeed({ size, deviceId: track.getSettings().deviceId });
  };

  const source = createVideoSource({
    video,
    environment,
    currentRun: () => liveRun()?.controller.signal,
  });
  const liveTrack = (): MediaStreamTrack | undefined =>
    liveRun()?.stream?.getVideoTracks()[0];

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
      return track ? applyTorch(track, isOn) : fail('not-running');
    },
    exposure: () => {
      const track = liveTrack();
      return track ? readExposure(track) : {};
    },
    stop: () => endRun('aborted'),
  };
};
