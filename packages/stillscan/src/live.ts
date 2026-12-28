import {
  createFrame,
  type ErrorCode,
  type Frame,
  type Quad,
  type Result,
} from '@stillscan/core';
import {
  signatureDistance,
  type Observation,
  type PageSignature,
  type SessionSettings,
  type SessionState,
} from '@stillscan/session';
import type { WorkerLink } from './worker-link';
import type { LiveDetection } from './worker/operations';

/**
 * Pause between two detections while a capture waits for frames, in
 * milliseconds. Detection and stacking share the worker, and now the picture
 * is what counts.
 */
const PAUSE_WHILE_CAPTURING = 500;

/** Pause after a failed detection, so that a permanent failure does not run hot. */
const PAUSE_AFTER_FAILURE = 1000;

/** Detections that have to agree before frames are collected. Earlier the phone is still on its way. */
const STEADY_DETECTIONS = 2;

/** Sightings in a row that have to differ before the collected frames count as those of another page. */
const CHANGED_SIGHTINGS = 2;

export interface LiveOptions {
  readonly link: WorkerLink;
  readonly settings: SessionSettings;
  readonly session: () => SessionState;
  readonly onDetection: (
    observation: Observation,
    seen: LiveDetection,
    roundTrip: number,
  ) => void;
  readonly onFailure: (code: ErrorCode, detail?: string) => void;
  /** Between 0 and 1; back to 0 when the collected frames are thrown away. */
  readonly onProgress: (progress: number) => void;
}

/**
 * Hands out the camera's frames. Each frame can go to the detection, to the
 * collection of good pictures, or to both; a second one is only a second
 * reference to the camera's buffer, not a copy. There is never more than one
 * frame on its way to either, so a slow phone skips frames and holds at most
 * four of the camera's buffers.
 */
export interface Live {
  /** For `camera.watch`. */
  readonly isReady: () => boolean;
  /** For `camera.watch`. Owns the frame. */
  readonly onFrame: (frame: Frame) => void;
  readonly setDetecting: (isDetecting: boolean) => void;
  /** While paused, only a capture that is running still gets frames. */
  readonly setPaused: (isPaused: boolean) => void;
  /** Starts, keeps or throws away the collection after the session took in an observation. */
  readonly follow: () => void;
  /** The collection to finish. It takes frames until `endFrames`, also when no page is in view. */
  readonly beginCapture: (quad: Quad | undefined) => number;
  /** The picture is taken. Until `endCapture` no frame is wanted, and a detection still under way does not count. */
  readonly endFrames: () => void;
  readonly endCapture: () => void;
  /** Takes progress from the worker, unless it is about an earlier collection. */
  readonly takeProgress: (collectionId: number, progress: number) => void;
  /** Throws away everything that is going on, for example because the camera stopped. */
  readonly reset: () => void;
}

interface Collection {
  readonly id: number;
  readonly signature?: PageSignature;
  readonly quad?: Quad;
  /** Sightings in a row that differ. */
  readonly changes: number;
  readonly isCapturing: boolean;
}

const cloneLiveFrame = (frame: Frame): Frame | undefined => {
  const { content, timestamp } = frame;
  return content.type === 'video-frame'
    ? createFrame(
        { type: 'video-frame', videoFrame: content.videoFrame.clone() },
        { timestamp },
      )
    : undefined;
};

export const createLive = ({
  link,
  settings,
  session,
  onDetection,
  onFailure,
  onProgress,
}: LiveOptions): Live => {
  let controller = new AbortController();
  let canDetect = false;
  let isPaused = false;
  /** The worker makes a page of what was collected. */
  let isMaking = false;
  let isLooking = false;
  let isOffering = false;
  let notBefore = 0;
  let collection: Collection | undefined;
  let lastCollectionId = 0;

  const wantsDetection = (): boolean =>
    canDetect &&
    !isPaused &&
    !isMaking &&
    !isLooking &&
    performance.now() >= notBefore;
  const wantsFrames = (): boolean => collection !== undefined && !isOffering;

  const pause = (milliseconds: number): void => {
    notBefore = performance.now() + milliseconds;
  };

  const detect = async (frame: Frame): Promise<void> => {
    isLooking = true;
    const { signal } = controller;
    const start = performance.now();
    const { timestamp } = frame;
    let result: Result<LiveDetection>;
    try {
      result = await link.call('detect', { frame }, { signal });
    } catch (error) {
      result = {
        success: false,
        error: { code: 'detection-failed', detail: String(error) },
      };
    }
    // After a reset, `isLooking` belongs to somebody else.
    if (signal.aborted) {
      return;
    }
    isLooking = false;
    if (!result.success) {
      const { code, detail } = result.error;
      pause(PAUSE_AFTER_FAILURE);
      onFailure(code, detail);
      return;
    }
    if (collection?.isCapturing) {
      pause(PAUSE_WHILE_CAPTURING);
    }
    const { detection, pictureSize, brightness, signature } = result.value;
    onDetection(
      {
        time: timestamp,
        detection,
        pictureSize,
        ...(brightness !== undefined && { brightness }),
        ...(signature && { signature }),
      },
      result.value,
      performance.now() - start,
    );
  };

  const collect = async (
    frame: Frame,
    { id, quad }: Collection,
  ): Promise<void> => {
    isOffering = true;
    const { signal } = controller;
    try {
      await link.call(
        'collect',
        { collectionId: id, frame, ...(quad && { quad }) },
        { signal },
      );
    } catch (error) {
      onFailure('capture-failed', String(error));
    }
    if (!signal.aborted) {
      isOffering = false;
    }
  };

  /** Forgets the calls under way; what they return belongs to nobody. */
  const abandonCalls = (): void => {
    controller.abort();
    controller = new AbortController();
    isLooking = false;
    isOffering = false;
    notBefore = 0;
  };

  const discard = (): void => {
    if (collection) {
      collection = undefined;
      onProgress(0);
      void link.call('discard', {});
    }
  };

  const begin = (
    page:
      { readonly quad: Quad; readonly signature?: PageSignature } | undefined,
    isCapturing: boolean,
  ): Collection => {
    lastCollectionId++;
    collection = {
      id: lastCollectionId,
      changes: 0,
      isCapturing,
      ...(page && { quad: page.quad }),
      ...(page?.signature && { signature: page.signature }),
    };
    onProgress(0);
    return collection;
  };

  return {
    isReady: () => wantsDetection() || wantsFrames(),
    onFrame: (frame) => {
      const target = wantsFrames() ? collection : undefined;
      if (wantsDetection()) {
        const second = target && cloneLiveFrame(frame);
        void detect(frame);
        if (target && second) {
          void collect(second, target);
        }
      } else if (target) {
        void collect(frame, target);
      } else {
        frame.close();
      }
    },
    setDetecting: (isDetecting) => {
      canDetect = isDetecting;
    },
    follow: () => {
      const { tracking } = session();
      const { page } = tracking;
      if (collection?.isCapturing) {
        // Without a page at the start the whole picture is wanted, whatever comes into view.
        if (collection.quad && page) {
          collection = { ...collection, quad: page.quad };
        }
        return;
      }
      if (!page || tracking.captured) {
        discard();
        return;
      }
      if (!collection) {
        if (tracking.steadyRun.length >= STEADY_DETECTIONS) {
          begin(page, false);
        }
        return;
      }
      const isDifferent =
        collection.signature !== undefined &&
        page.signature !== undefined &&
        signatureDistance(collection.signature, page.signature) >=
          settings.autoCapture.signatureChange;
      const changes = isDifferent ? collection.changes + 1 : 0;
      if (changes >= CHANGED_SIGHTINGS) {
        discard();
      } else {
        collection = { ...collection, changes, quad: page.quad };
      }
    },
    beginCapture: (quad) => {
      if (collection) {
        collection = { ...collection, isCapturing: true };
        return collection.id;
      }
      return begin(quad && { quad }, true).id;
    },
    endFrames: () => {
      abandonCalls();
      // The worker has finished this collection; there is nothing to throw away.
      collection = undefined;
      isMaking = true;
    },
    endCapture: () => {
      // Still there when the capture failed before the picture was taken. The worker has finished it as well.
      collection = undefined;
      isMaking = false;
      notBefore = 0;
    },
    takeProgress: (collectionId, progress) => {
      if (collection?.id === collectionId) {
        onProgress(progress);
      }
    },
    setPaused: (next) => {
      isPaused = next;
    },
    reset: () => {
      abandonCalls();
      isMaking = false;
      discard();
    },
  };
};
