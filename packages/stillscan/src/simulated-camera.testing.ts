/** Test helper: a camera that shows simulated bursts of a fictional document. */
import type { PixelImage, Quad, Size } from '@stillscan/core';
import {
  createBurst,
  createDocument,
  drawDocument,
  type BurstOptions,
  type DocumentKind,
} from '@stillscan/testing';

/** What the camera shows: a few frames, over and over. */
export interface Scene {
  readonly size: Size;
  readonly frames: readonly ImageData[];
  /** The page's corners in each frame. */
  readonly quads: readonly (Quad | undefined)[];
  /** The page without any camera. */
  readonly page?: PixelImage;
}

export interface SceneOptions extends Partial<
  Omit<BurstOptions, 'page' | 'imageSize'>
> {
  readonly document?: DocumentKind;
  readonly size?: Size;
}

const toImageData = ({ data, width, height }: PixelImage): ImageData =>
  new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height);

export const createScene = ({
  document: kind,
  size = { width: 1080, height: 1440 },
  frameCount = 6,
  seed = 1,
  ...options
}: SceneOptions = {}): Scene => {
  const document = kind && createDocument(kind, seed);
  const page = document && drawDocument(document, 6);
  const burst = createBurst({
    seed,
    imageSize: size,
    frameCount,
    ...options,
    ...(document && page && { page: { image: page, size: document.size } }),
  });
  return {
    size,
    frames: burst.truth.map((_, i) => toImageData(burst.render(i))),
    quads: burst.truth.map(({ quad }) => quad),
    ...(page && { page }),
  };
};

export interface SimulatedCamera {
  /** For `navigator.mediaDevices`. */
  readonly getUserMedia: () => Promise<MediaStream>;
  readonly show: (scene: Scene) => void;
  /** Ends the running tracks like a phone that takes the camera away. */
  readonly end: () => void;
  readonly dispose: () => void;
}

export const createSimulatedCamera = (
  first: Scene,
  framesPerSecond = 30,
): SimulatedCamera => {
  let scene = first;
  let index = 0;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  const tracks = new Set<MediaStreamTrack>();
  const draw = (): void => {
    if (
      canvas.width !== scene.size.width ||
      canvas.height !== scene.size.height
    ) {
      canvas.width = scene.size.width;
      canvas.height = scene.size.height;
    }
    context?.putImageData(scene.frames[index % scene.frames.length], 0, 0);
    index++;
  };
  draw();
  const timer = setInterval(draw, 1000 / framesPerSecond);
  return {
    getUserMedia: async () => {
      const stream = canvas.captureStream(framesPerSecond);
      stream.getVideoTracks().forEach((track) => tracks.add(track));
      return stream;
    },
    show: (next) => {
      scene = next;
      index = 0;
    },
    end: () =>
      tracks.forEach((track) => {
        track.stop();
        // `stop` is silent; a camera that is taken away is not.
        track.dispatchEvent(new Event('ended'));
      }),
    dispose: () => {
      clearInterval(timer);
      tracks.forEach((track) => track.stop());
    },
  };
};
