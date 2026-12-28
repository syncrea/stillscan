/** Test helper: the SDK's own simulated camera and comparison, which it does not publish. */
import type { Size } from '@syncrea/stillscan';

interface Pixels {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** What the camera shows. */
export interface Scene {
  readonly size: Size;
  readonly frames: readonly ImageData[];
  /** The page without any camera. */
  readonly page?: Pixels;
}

export interface SimulatedCamera {
  readonly getUserMedia: () => Promise<MediaStream>;
  readonly show: (scene: Scene) => void;
  readonly end: () => void;
  readonly dispose: () => void;
}

interface CameraModule {
  readonly createScene: (options: {
    readonly document?: 'form';
    readonly seed?: number;
    readonly tilt?: { readonly x: number; readonly y: number };
    readonly frameCount?: number;
  }) => Scene;
  readonly createSimulatedCamera: (first: Scene) => SimulatedCamera;
}

interface LikenessModule {
  /** 1 is the same picture, 0 an unrelated one. */
  readonly likeness: (file: Blob, page: Pixels) => Promise<number>;
}

/** Fetched, not imported: only the SDK itself may import its internal files. */
const load = async <T>(file: string): Promise<T> => {
  const url = new URL(
    `../../../packages/stillscan/src/${file}`,
    import.meta.url,
  ).href;
  return (await import(/* @vite-ignore */ url)) as T;
};

export const loadSimulation = async (): Promise<
  CameraModule & LikenessModule
> => ({
  ...(await load<CameraModule>('simulated-camera.testing.ts')),
  ...(await load<LikenessModule>('likeness.testing.ts')),
});
