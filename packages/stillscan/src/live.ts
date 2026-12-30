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
import type { CollectionProgress } from './page-operations';
import type { LiveDetection } from './worker/finder';

/**
 * Pause between two frames for a picture that is good enough, in milliseconds.
 * The next ones keep it up to date until the shutter, at a part of the work: a
 * look takes 0.05 to 0.2 s on the measured phone.
 */
const PAUSE_WHEN_DONE = 250;

/**
 * Pause between two looks of a slow phone while nobody holds still for a
 * picture, in milliseconds. It leaves the phone time for the live picture.
 */
const PAUSE_WHEN_SLOW = 120;

/** Pause after a failed detection, so that a permanent failure does not run hot. */
const PAUSE_AFTER_FAILURE = 1000;

/**
 * Sightings of a page without problems before frames are collected. The very
 * first: it may already lie still, and a second one takes a large part of the
 * time people hold still. If it does not, sharper frames replace these.
 */
const STEADY_DETECTIONS = 1;

/** Sightings in a row that have to differ before the collected frames count as those of another page. */
const CHANGED_SIGHTINGS = 2;

export interface LiveOptions {
  readonly link: WorkerLink;
  readonly settings: SessionSettings;
  /** Frames for a picture are taken from this time on, by `performance.now()`. Those before it show another exposure. */
  readonly framesFrom: () => number;
  /** For how long frames are exposed now, in milliseconds, if the scanner has set it. */
  readonly exposureTime: () => number | undefined;
  readonly session: () => SessionState;
  /** Whether looking for the page and collecting frames have to take turns. */
  readonly isSlow: () => boolean;
  readonly onDetection: (
    observation: Observation,
    seen: LiveDetection,
    roundTrip: number,
  ) => void;
  readonly onFailure: (code: ErrorCode, detail?: string) => void;
  /** Between 0 and 1; back to 0 when the collected frames are thrown away. */
  readonly onProgress: (progress: number) => void;
  /** Whether one frame of the page in view has too much noise. */
  readonly onNoise: (isNoisy: boolean) => void;
  /** Whether the best frame is from while the page moved. `undefined` until the first one was looked at. */
  readonly onMovement: (isMoving: boolean | undefined) => void;
}

/** What is known on the page about the frames that were collected. */
export interface CollectedFrames {
  /** At least one frame of the page is on its way to the worker or there. */
  readonly hasFrames: boolean;
  readonly isReady: boolean;
  readonly isNoisy: boolean;
  /** Noise of one frame. Left out until it was measured. */
  readonly noise?: number;
}

const NOTHING: CollectedFrames = {
  hasFrames: false,
  isReady: false,
  isNoisy: false,
};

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
  /** The exposure changed: frames from before it do not fit to those after it, nor does their noise. */
  readonly dropFrames: () => void;
  /** The collection to finish. It takes frames until `endFrames`, also when no page is in view. */
  readonly beginCapture: (quad: Quad | undefined) => number;
  /** How far the frames for the page in view are. */
  readonly collected: () => CollectedFrames;
  /** The picture is taken. Until `endCapture` no frame is wanted, and a detection still under way does not count. */
  readonly endFrames: () => void;
  readonly endCapture: () => void;
  /** Takes progress from the worker, unless it is about an earlier collection. */
  readonly takeProgress: (progress: CollectionProgress) => void;
  /** Throws away everything that is going on, for example because the camera stopped. */
  readonly reset: () => void;
}

interface Collection {
  readonly id: number;
  readonly signature?: PageSignature;
  /** The corners that the signature was taken at. */
  readonly signedAt?: Quad;
  readonly quad?: Quad;
  /** Sightings in a row that differ. */
  readonly changes: number;
  readonly isCapturing: boolean;
  /** Nothing but a much sharper frame can make it better. */
  readonly isDone: boolean;
  readonly frames: CollectedFrames;
}

const cloneLiveFrame = (frame: Frame): Frame | undefined => {
  const { content, timestamp } = frame;
  return content.type === 'video-frame'
    ? createFrame(
        { ...content, videoFrame: content.videoFrame.clone() },
        { timestamp },
      )
    : undefined;
};

export const createLive = ({
  link,
  settings,
  framesFrom,
  exposureTime,
  session,
  isSlow,
  onDetection,
  onFailure,
  onProgress,
  onNoise,
  onMovement,
}: LiveOptions): Live => {
  let controller = new AbortController();
  let canDetect = false;
  let isPaused = false;
  /** The worker makes a page of what was collected. */
  let isMaking = false;
  let isLooking = false;
  let isOffering = false;
  /** On a slow phone: whose turn it is when both want the next frame. */
  let isFramesTurn = false;
  let notBefore = 0;
  let lastOffer = -Infinity;
  let collection: Collection | undefined;
  let lastCollectionId = 0;
  /** What the latest look saw where the page was when its signature was taken. */
  let there:
    { readonly quad: Quad; readonly signature: PageSignature } | undefined;

  const wantsDetection = (): boolean =>
    canDetect &&
    !isPaused &&
    !isMaking &&
    // Where the page is, is known. Now only the picture counts.
    !collection?.isCapturing &&
    !isLooking &&
    !(isSlow() && isOffering) &&
    performance.now() >= notBefore;
  const wantsFrames = (): boolean =>
    collection !== undefined &&
    !isOffering &&
    // Somebody who pressed the shutter does not wait for a look.
    !(isSlow() && isLooking && !collection.isCapturing) &&
    performance.now() >= framesFrom() &&
    (!collection.isDone || performance.now() - lastOffer >= PAUSE_WHEN_DONE);

  const pause = (milliseconds: number): void => {
    notBefore = performance.now() + milliseconds;
  };

  const detect = async (frame: Frame): Promise<void> => {
    isLooking = true;
    const { signal } = controller;
    const start = performance.now();
    const { timestamp } = frame;
    const known = collection?.signedAt;
    let result: Result<LiveDetection>;
    try {
      result = await link.call(
        'detect',
        { frame, ...(known && { known }) },
        { signal },
      );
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
    isFramesTurn = true;
    if (isSlow() && (!collection || collection.isDone)) {
      pause(PAUSE_WHEN_SLOW);
    }
    if (!result.success) {
      const { code, detail } = result.error;
      pause(PAUSE_AFTER_FAILURE);
      onFailure(code, detail);
      return;
    }
    const { detection, pictureSize, brightness, signature, signatureThere } =
      result.value;
    there = known &&
      signatureThere && { quad: known, signature: signatureThere };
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
    lastOffer = performance.now();
    if (collection?.id === id) {
      collection = {
        ...collection,
        frames: { ...collection.frames, hasFrames: true },
      };
    }
    const { signal } = controller;
    const exposed = exposureTime();
    try {
      await link.call(
        'collect',
        {
          collectionId: id,
          frame,
          ...(quad && { quad }),
          ...(exposed !== undefined && { exposureTime: exposed }),
        },
        { signal },
      );
    } catch (error) {
      onFailure('capture-failed', String(error));
    }
    if (!signal.aborted) {
      isOffering = false;
      isFramesTurn = false;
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
      onNoise(false);
      onMovement(undefined);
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
      isDone: false,
      frames: NOTHING,
      ...(page && { quad: page.quad }),
      ...(page?.signature && {
        signature: page.signature,
        signedAt: page.quad,
      }),
    };
    onProgress(0);
    onNoise(false);
    onMovement(undefined);
    return collection;
  };

  return {
    isReady: () => wantsDetection() || wantsFrames(),
    onFrame: (frame) => {
      const target = wantsFrames() ? collection : undefined;
      const isTaken = target !== undefined && isSlow() && isFramesTurn;
      if (wantsDetection() && !isTaken) {
        const second = target && !isSlow() ? cloneLiveFrame(frame) : undefined;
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
        return;
      }
      if (!page || tracking.captured) {
        discard();
        return;
      }
      if (!collection) {
        // In the dark, only a frame can tell whether it is too dark.
        const isOnlyDark =
          tracking.problems.length > 0 &&
          tracking.problems.every((problem) => problem === 'too-dark');
        if (tracking.steadyRun.length >= STEADY_DETECTIONS || isOnlyDark) {
          begin(page, false);
        }
        return;
      }
      const { signature: before, signedAt } = collection;
      const looksOther = (now: PageSignature): boolean =>
        before !== undefined &&
        signatureDistance(before, now) >= settings.autoCapture.signatureChange;
      const isDifferent =
        page.signature !== undefined &&
        looksOther(page.signature) &&
        // An outline that jumps, as between the paper's edge and a coloured
        // bar along it, makes the same page look like another one.
        !(there && there.quad === signedAt && !looksOther(there.signature));
      const changes = isDifferent ? collection.changes + 1 : 0;
      if (changes >= CHANGED_SIGHTINGS) {
        discard();
      } else {
        // One that began while the light changed has no signature yet.
        collection = {
          ...collection,
          changes,
          quad: page.quad,
          ...(!before &&
            page.signature && {
              signature: page.signature,
              signedAt: page.quad,
            }),
        };
      }
    },
    dropFrames: () => {
      if (!collection?.isCapturing) {
        discard();
      }
    },
    beginCapture: (quad) => {
      if (collection) {
        collection = { ...collection, isCapturing: true };
        return collection.id;
      }
      return begin(quad && { quad }, true).id;
    },
    collected: () => collection?.frames ?? NOTHING,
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
    takeProgress: ({
      collectionId,
      progress,
      isReady,
      isNoisy,
      isMoving,
      singleNoise,
    }) => {
      if (collection?.id === collectionId) {
        collection = {
          ...collection,
          isDone: progress === 1,
          frames: {
            ...collection.frames,
            isReady,
            isNoisy,
            ...(singleNoise !== undefined && { noise: singleNoise }),
          },
        };
        onProgress(progress);
        onNoise(isNoisy);
        onMovement(isMoving);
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
