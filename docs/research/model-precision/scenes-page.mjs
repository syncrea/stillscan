/** Runs inside the browser: draws one scene and prepares it like the SDK. */
import { createFrame } from '@stillscan/core';
import {
  createBurst,
  createDocument,
  createRandom,
  DOCUMENT_KINDS,
  drawDocument,
  SURFACES,
} from '@stillscan/testing';
import { frameToInput } from '@repo/detection/src/preprocess.ts';
import { padPicture } from '@repo/stillscan/src/worker/small-picture.ts';

const INPUT = {
  width: 256,
  height: 256,
  layout: 'nchw',
  channelOrder: 'rgb',
  dataType: 'float32',
  resize: 'stretch',
  scale: 1 / 255,
};
const ROOM_AROUND = 0.15;

/** Light, noise and position per group. Angles in degrees. */
const GROUPS = {
  usual: (r) => ({
    brightness: r.between(0.3, 1),
    noise: r.between(0.5, 2.5),
    turn: r.between(-20, 20),
  }),
  dim: (r) => ({
    brightness: r.between(0.04, 0.15),
    noise: r.between(2, 3),
    turn: r.between(-20, 20),
  }),
  noisy: (r) => ({
    brightness: r.between(0.2, 0.6),
    noise: r.between(3, 5),
    turn: r.between(-20, 20),
  }),
  turned: (r) => ({
    brightness: r.between(0.15, 1),
    noise: r.between(0.5, 2.5),
    turn: r.between(45, 315),
  }),
  'cut off': (r) => ({
    brightness: r.between(0.15, 1),
    noise: r.between(0.5, 2.5),
    turn: r.between(-20, 20),
    coverage: r.between(0.8, 1.1),
    shift: { x: r.between(-0.25, 0.25), y: r.between(-0.25, 0.25) },
  }),
  empty: (r) => ({
    brightness: r.between(0.04, 1),
    noise: r.between(0.5, 5),
  }),
};

/** By how much of the long side the corner that is farthest out is outside. */
const outside = (quad, { width, height }) =>
  Math.max(
    ...Object.values(quad).map(({ x, y }) =>
      Math.max(-x, -y, x - width, y - height),
    ),
  ) / Math.max(width, height);

window.draw = async (group, seed) => {
  const random = createRandom(seed);
  const imageSize =
    seed % 2 ? { width: 640, height: 480 } : { width: 360, height: 640 };
  const base = {
    seed,
    imageSize,
    surface: SURFACES[seed % SURFACES.length],
    frameCount: 1,
    falloff: random.between(0, 0.4),
  };
  const draw = () => {
    if (group === 'empty')
      return createBurst({ ...base, ...GROUPS.empty(random) });
    const document = createDocument(random.pick(DOCUMENT_KINDS), seed);
    const page = { image: drawDocument(document, 3), size: document.size };
    for (;;) {
      const burst = createBurst({
        ...base,
        page,
        coverage: random.between(0.5, 0.95),
        tilt: { x: random.between(-25, 25), y: random.between(-25, 25) },
        shift: {
          x: random.between(-0.15, 0.15),
          y: random.between(-0.15, 0.15),
        },
        ...GROUPS[group](random),
      });
      const out = outside(burst.truth[0].quad, imageSize);
      if (group === 'cut off' ? out > 0.01 && out < 0.1 : out < -0.01)
        return burst;
    }
  };
  const burst = draw();
  const picture = burst.render(0);
  const by = Math.round(Math.max(picture.width, picture.height) * ROOM_AROUND);
  const padded = padPicture(picture, by);
  const frame = createFrame({ type: 'pixels', pixels: padded });
  const input = frameToInput(frame, INPUT);
  frame.close();
  const body = new Blob([input, picture.data]);
  await fetch(`/upload/${seed}`, { method: 'POST', body });
  const { quad } = burst.truth[0];
  return {
    seed,
    group,
    width: picture.width,
    height: picture.height,
    by,
    ...(quad && {
      truth: ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].map((c) => [
        quad[c].x,
        quad[c].y,
      ]),
    }),
  };
};
