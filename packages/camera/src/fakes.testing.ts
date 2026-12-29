import type { Size } from '@stillscan/core';
import type { CameraEnvironment } from './environment';

/** Lets everything that is already settled run. */
export const settle = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve));

type FrameCallback = (now: number, metadata: { mediaTime: number }) => void;

/** A video element that plays whatever stream it is given and shows frames on command. */
export class FakeVideo extends EventTarget {
  srcObject: FakeStream | null = null;
  muted = false;
  playsInline = false;
  videoWidth = 0;
  videoHeight = 0;
  plays = 0;
  playError: Error | undefined;
  readonly callbacks = new Map<number, FrameCallback>();
  #handles = 0;
  #time = 0;
  /** Tells the time 0 for every picture, as a browser may do for a live camera. */
  isTimeless = false;

  async play(): Promise<void> {
    this.plays++;
    if (this.playError) {
      throw this.playError;
    }
    this.resize(this.srcObject?.size ?? { width: 0, height: 0 });
  }

  resize({ width, height }: Size): void {
    this.videoWidth = width;
    this.videoHeight = height;
    this.dispatchEvent(new Event('resize'));
  }

  requestVideoFrameCallback(callback: FrameCallback): number {
    this.callbacks.set(++this.#handles, callback);
    return this.#handles;
  }

  cancelVideoFrameCallback(handle: number): void {
    this.callbacks.delete(handle);
  }

  /** Presents one picture. */
  async show(): Promise<void> {
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();
    this.#time += this.isTimeless ? 0 : 0.04;
    callbacks.forEach((callback) => callback(0, { mediaTime: this.#time }));
    await settle();
  }

  /** Counts from 0 again, as after a new start. */
  rewind(): void {
    this.#time = 0;
  }

  asElement(): HTMLVideoElement {
    return this as unknown as HTMLVideoElement;
  }
}

export class FakeTrack extends EventTarget {
  readyState: 'live' | 'ended' = 'live';
  muted = false;
  readonly applied: unknown[] = [];
  settings: object = { deviceId: 'rear' };
  capabilities: object = {};
  applyError: Error | undefined;

  stop(): void {
    this.readyState = 'ended';
  }

  /** Ends by itself, which unlike `stop()` fires the event. */
  end(): void {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }

  getSettings(): object {
    return this.settings;
  }

  getCapabilities(): object {
    return this.capabilities;
  }

  async applyConstraints(constraints: unknown): Promise<void> {
    if (this.applyError) {
      throw this.applyError;
    }
    this.applied.push(constraints);
  }

  asTrack(): MediaStreamTrack {
    return this as unknown as MediaStreamTrack;
  }
}

export class FakeStream {
  readonly track = new FakeTrack();
  constructor(readonly size: Size) {}
  getTracks(): readonly FakeTrack[] {
    return [this.track];
  }
  getVideoTracks(): readonly FakeTrack[] {
    return [this.track];
  }
}

/** Counts what was made and what was closed. */
export interface Ledger {
  made: number;
  closed: number;
}

export interface FakeEnvironment {
  readonly environment: CameraEnvironment;
  readonly pictures: Ledger;
  readonly requests: MediaStreamConstraints[];
  readonly streams: FakeStream[];
  /** What `getUserMedia` does. Grants 3840 x 2160 at first. */
  grant: () => Promise<FakeStream>;
  copy: () => Promise<void>;
  readonly turnScreen: () => void;
  readonly showPage: () => void;
  readonly hidePage: () => void;
}

export const createFakeEnvironment = (
  overrides: Partial<CameraEnvironment> = {},
): FakeEnvironment => {
  const pictures: Ledger = { made: 0, closed: 0 };
  const requests: MediaStreamConstraints[] = [];
  const streams: FakeStream[] = [];
  const visible = new Set<() => void>();
  const hidden = new Set<() => void>();
  const turned = new Set<() => void>();
  const picture = ({ width, height }: Size): object => {
    pictures.made++;
    return {
      width,
      height,
      displayWidth: width,
      displayHeight: height,
      close: () => pictures.closed++,
    };
  };
  const fake: FakeEnvironment = {
    pictures,
    requests,
    streams,
    grant: async () => new FakeStream({ width: 3840, height: 2160 }),
    copy: async () => undefined,
    turnScreen: () => turned.forEach((callback) => callback()),
    showPage: () => visible.forEach((callback) => callback()),
    hidePage: () => hidden.forEach((callback) => callback()),
    environment: {
      isSecureContext: true,
      canReadFrames: true,
      mediaDevices: {
        getUserMedia: async (constraints) => {
          requests.push(constraints ?? {});
          const stream = await fake.grant();
          streams.push(stream);
          return stream as unknown as MediaStream;
        },
        enumerateDevices: async () => [],
      },
      onPageVisible: (callback, signal) => {
        visible.add(callback);
        signal.addEventListener('abort', () => visible.delete(callback));
      },
      onPageHidden: (callback, signal) => {
        hidden.add(callback);
        signal.addEventListener('abort', () => hidden.delete(callback));
      },
      isWebKit: false,
      isInView: () => true,
      lookAtBoth: () => undefined,
      drawPicture: (video) =>
        picture({
          width: video.videoWidth,
          height: video.videoHeight,
        }) as ImageBitmap,
      onScreenTurned: (callback, signal) => {
        turned.add(callback);
        signal.addEventListener('abort', () => turned.delete(callback));
      },
      createVideoFrame: (video) =>
        picture({
          width: video.videoWidth,
          height: video.videoHeight,
        }) as VideoFrame,
      createBitmap: async (video, crop) => {
        const size = crop ?? {
          width: video.videoWidth,
          height: video.videoHeight,
        };
        await fake.copy();
        return picture(size) as ImageBitmap;
      },
      ...overrides,
    },
  };
  return fake;
};
