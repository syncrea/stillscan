/** Draws frames of a scene. Several of these share the work, because a large frame takes seconds. */
import {
  createBurst,
  createDocument,
  drawDocument,
  type Burst,
} from '@stillscan/testing';
import type { SceneOptions } from './scenes';

let known: { readonly key: string; readonly burst: Burst } | undefined;

const burstOf = ({
  document: kind,
  documentScale,
  ...options
}: SceneOptions): Burst => {
  const document = kind && createDocument(kind, options.seed);
  return createBurst({
    ...options,
    ...(document && {
      page: {
        image: drawDocument(document, documentScale),
        size: document.size,
      },
    }),
  });
};

self.onmessage = ({
  data: { scene, index },
}: MessageEvent<{
  readonly scene: SceneOptions;
  readonly index: number;
}>) => {
  const key = JSON.stringify(scene);
  if (known?.key !== key) {
    known = { key, burst: burstOf(scene) };
  }
  const { data, width, height } = known.burst.render(index);
  const image = new ImageData(
    data as Uint8ClampedArray<ArrayBuffer>,
    width,
    height,
  );
  self.postMessage(
    { image, quad: known.burst.truth[index].quad },
    { transfer: [image.data.buffer] },
  );
};
