import {
  applyHomographyToQuad,
  composeHomographies,
  createFrame,
  invertHomography,
  mapQuad,
  quadFromSize,
  translation,
  type Frame,
  type Homography,
  type PixelImage,
  type Point,
  type Quad,
  type Size,
} from '@stillscan/core';
import { createRandom, type Random } from './random';
import { drawSurface, type Surface } from './surface';

export interface BurstOptions {
  readonly seed: number;
  /** Size of the simulated camera picture. */
  readonly imageSize: Size;
  /** The page's picture (`rgba8`) and its paper size in millimetres. Leave out for a scene without a page. */
  readonly page?: { readonly image: PixelImage; readonly size: Size };
  readonly surface?: Surface;
  readonly frameCount?: number;
  readonly framesPerSecond?: number;
  /** How much of the picture the untilted page fills, 0 to 1. */
  readonly coverage?: number;
  /** Camera tilt in degrees over the horizontal (x) and vertical (y) axis. */
  readonly tilt?: Point;
  /** Turn of the page in degrees. */
  readonly turn?: number;
  /** Shift of the page, as a share of the picture. */
  readonly shift?: Point;
  /** Focal length as a share of the picture's long side. */
  readonly focalLength?: number;
  /** Strength of the hand's tremor, in degrees. 0 is a tripod. */
  readonly tremor?: number;
  /**
   * Millimetres per second by which the page passes under the phone all the
   * time, besides the tremor. 10 is a hand that moves slowly.
   */
  readonly drift?: Point;
  /** The page swings to and fro under the phone, by these millimetres to each side: a hand that is not at rest yet. */
  readonly sway?: Point & {
    /** Seconds from one side to the other and back. */
    readonly period: number;
  };
  /** Seconds the shutter is open. With tremor or drift, this is what makes motion blur. */
  readonly exposureTime?: number;
  /** Brightness: 1 is well lit, 0.1 is dim. */
  readonly brightness?: number;
  /** How much the brightness differs from frame to frame, 0 to 1. */
  readonly flicker?: number;
  /** How much darker the far side is, 0 to 1. */
  readonly falloff?: number;
  /** 0 is no noise, 1 a phone in good light, 3 a phone in dim light. */
  readonly noise?: number;
  /**
   * Pixels on each side over which the noise is smoothed, like the noise
   * removal of a phone leaves it: soft blotches that neighbours share. 0 is
   * independent from pixel to pixel. The strength stays the same.
   */
  readonly grain?: number;
  /** Blur of the lens in pixels (standard deviation). */
  readonly lensBlur?: number;
  /** How the phone still moves when the burst begins. Left out, it only trembles. */
  readonly arrival?: Arrival;
}

/** The way into the final position. All numbers are what is still to go at the first frame. */
export interface Arrival {
  /** Seconds until the phone rests. */
  readonly duration: number;
  /** Degrees. */
  readonly tilt?: Point;
  /** Degrees. */
  readonly turn?: number;
  /** As a share of the picture. */
  readonly shift?: Point;
  /** How much further away the phone is, as a share of the final distance. */
  readonly distance?: number;
}

/** What is known for certain about a simulated frame. */
export interface FrameTruth {
  /** Milliseconds since the first frame. */
  readonly timestamp: number;
  /** The page's corners when the shutter was half way, or nothing without a page. */
  readonly quad?: Quad;
  /** From millimetres on the table (the page's centre is 0, 0) to pixels. */
  readonly tableToFrame: Homography;
  /** Path of the picture's centre while the shutter was open, in pixels. */
  readonly motionBlur: number;
  /** Factor on the light of this frame. */
  readonly exposure: number;
}

export interface Burst {
  readonly truth: readonly FrameTruth[];
  /** Focal length in pixels. */
  readonly focalLength: number;
  /** Resolution of the untilted page in the picture. */
  readonly pixelsPerMillimetre: number;
  /** Renders a frame. Takes a few seconds for 4K, so render only what is needed. */
  readonly render: (index: number) => PixelImage;
  /** The same as a frame with its timestamp, owned by the caller. */
  readonly frame: (index: number) => Frame;
  /** The true mapping from one frame's pixels to another's, for points on the table. */
  readonly referenceToFrame: (
    referenceIndex: number,
    index: number,
  ) => Homography;
}

/** Side of the painted table, in millimetres and in pixels. It repeats beyond. */
const TABLE_SIZE = 1200;
const TABLE_PIXELS = 1200;

/** Positions of the shutter and the lens blur that are averaged for each pixel. */
const SAMPLES = 9;
/** Most of them. With more blur than this in pixels, edges would show as a row of copies. */
const MAX_SAMPLES = 41;
/** Steps through the moments, so that neighbouring spots of the lens see different ones. A power of two reaches all of an odd number. */
const STRIDE = 4;

const NOISE_TABLE_SIZE = 1 << 16;

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/** Linear light (4096 steps) back to sRGB bytes. */
const toEncoded = Uint8ClampedArray.from({ length: 4097 }, (_, i) => {
  const v = i / 4096;
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
});

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

interface Pose {
  readonly tiltX: number;
  readonly tiltY: number;
  readonly turn: number;
  readonly x: number;
  readonly y: number;
}

/** A flat table seen by a pinhole camera. Angles in radians, lengths in millimetres. */
const projectTable = (
  { tiltX, tiltY, turn, x, y }: Pose,
  distance: number,
  focal: number,
  { width, height }: Size,
): Homography => {
  const [cx, sx] = [Math.cos(tiltX), Math.sin(tiltX)];
  const [cy, sy] = [Math.cos(tiltY), Math.sin(tiltY)];
  const [ct, st] = [Math.cos(turn), Math.sin(turn)];
  // Turn on the table, then tilt over x, then over y.
  const scene: Homography = [
    cy * ct + sy * sx * st,
    -cy * st + sy * sx * ct,
    x,
    cx * st,
    cx * ct,
    y,
    -sy * ct + cy * sx * st,
    sy * st + cy * sx * ct,
    distance,
  ];
  const lens: Homography = [focal, 0, width / 2, 0, focal, height / 2, 0, 0, 1];
  return composeHomographies(scene, lens);
};

/** A hand's tremor over time: a few slow waves with random phases, about 1 on average. */
const createWobble = (random: Random): ((seconds: number) => number) => {
  const waves = [1.3, 3.1, 5.3, 8.7].map((frequency) => ({
    speed: 2 * Math.PI * frequency * random.between(0.8, 1.25),
    phase: random.between(0, 2 * Math.PI),
    // Fast movements are smaller than slow ones.
    size: random.between(0.6, 1.4) / Math.sqrt(frequency),
  }));
  return (seconds) =>
    waves.reduce(
      (sum, { speed, phase, size }) =>
        sum + size * Math.sin(speed * seconds + phase),
      0,
    );
};

/** From 1 at the start to 0 at rest, slow at both ends. */
const shareToGo = (seconds: number, duration: number): number => {
  if (seconds >= duration) {
    return 0;
  }
  const done = Math.max(seconds / duration, 0);
  return 1 - done * done * (3 - 2 * done);
};

const invert = (h: Homography): Homography => {
  const inverse = invertHomography(h);
  if (!inverse) {
    throw new Error('stillscan testing: the table is seen edge-on');
  }
  return inverse;
};

/** Smooth noise with a deviation of 1. All colours share it, as brightness noise does. */
const drawBlotches = (
  { width, height }: Size,
  radius: number,
  random: Random,
): Float32Array => {
  const [padded, rows] = [width + 2 * radius, height + 2 * radius];
  const count = 2 * radius + 1;
  // The sum over a square of independent values deviates by its side.
  const share = 1 / count;
  const sums = new Float32Array(width);
  const lines: Float32Array[] = [];
  const output = new Float32Array(width * height);
  const table = Float32Array.from({ length: NOISE_TABLE_SIZE }, random.normal);
  for (let y = 0; y < rows; y++) {
    const start = random.integer(0, NOISE_TABLE_SIZE - 1);
    const line = new Float32Array(width);
    let sum = 0;
    for (let x = 0; x < padded; x++) {
      sum += table[(start + x) & (NOISE_TABLE_SIZE - 1)];
      if (x >= count) {
        sum -= table[(start + x - count) & (NOISE_TABLE_SIZE - 1)];
      }
      if (x >= count - 1) {
        line[x - count + 1] = sum * share;
      }
    }
    lines.push(line);
    const leaving = lines[y - count];
    for (let x = 0; x < width; x++) {
      sums[x] += line[x] - (leaving?.[x] ?? 0);
    }
    if (y >= count - 1) {
      output.set(sums, (y - count + 1) * width);
    }
  }
  return output;
};

/**
 * Simulates a handheld burst: a camera with tremor over a flat table, motion
 * blur from the movement while the shutter is open, light, and noise that
 * depends on the light. The same options give the same burst.
 */
export const createBurst = ({
  seed,
  imageSize,
  page,
  surface = 'dark-desk',
  frameCount = 15,
  framesPerSecond = 30,
  coverage = 0.8,
  tilt = { x: 0, y: 0 },
  turn = 0,
  shift = { x: 0, y: 0 },
  focalLength = 0.95,
  tremor = 0.1,
  drift = { x: 0, y: 0 },
  sway = { x: 0, y: 0, period: 1 },
  exposureTime = 1 / 100,
  brightness = 1,
  flicker = 0.03,
  falloff = 0.15,
  noise = 1,
  grain = 0,
  lensBlur = 0.5,
  arrival = { duration: 0 },
}: BurstOptions): Burst => {
  if (page && page.image.format !== 'rgba8') {
    throw new Error('stillscan testing: the page image has to be rgba8');
  }
  const random = createRandom(seed);
  const { width, height } = imageSize;
  const focal = focalLength * Math.max(width, height);
  const paper = page?.size ?? { width: 210, height: 297 };
  const pixelsPerMillimetre =
    coverage * Math.min(width / paper.width, height / paper.height);
  const distance = focal / pixelsPerMillimetre;

  const wobbles = Array.from({ length: 5 }, (_, i) =>
    createWobble(random.fork(i)),
  );
  const tableAt = (seconds: number): Homography => {
    const [w0, w1, w2, w3, w4] = wobbles.map(
      (wobble) => radians(tremor) * wobble(seconds),
    );
    const swing = Math.sin((2 * Math.PI * seconds) / sway.period);
    const toGo = shareToGo(seconds, arrival.duration);
    const { tilt: farTilt, shift: farShift } = arrival;
    // Turning the phone moves the picture far more than it tilts it.
    return projectTable(
      {
        tiltX: radians(tilt.x + toGo * (farTilt?.x ?? 0)) + w0 * 0.3,
        tiltY: radians(tilt.y + toGo * (farTilt?.y ?? 0)) + w1 * 0.3,
        turn: radians(turn + toGo * (arrival.turn ?? 0)) + w2,
        x:
          ((shift.x + toGo * (farShift?.x ?? 0)) * width) /
            pixelsPerMillimetre +
          drift.x * seconds +
          sway.x * swing +
          w3 * distance,
        y:
          ((shift.y + toGo * (farShift?.y ?? 0)) * height) /
            pixelsPerMillimetre +
          drift.y * seconds +
          sway.y * swing +
          w4 * distance,
      },
      distance * (1 + toGo * (arrival.distance ?? 0)),
      focal,
      imageSize,
    );
  };

  const paperOnTable = mapQuad(quadFromSize(paper), ({ x, y }) => ({
    x: x - paper.width / 2,
    y: y - paper.height / 2,
  }));
  const centreAt = (seconds: number): Point => {
    const h = tableAt(seconds);
    return { x: h[2] / h[8], y: h[5] / h[8] };
  };
  const truth = Array.from({ length: frameCount }, (_, i): FrameTruth => {
    const seconds = i / framesPerSecond;
    const tableToFrame = tableAt(seconds);
    const path = Array.from({ length: SAMPLES }, (_, s) =>
      centreAt(seconds + (s / (SAMPLES - 1) - 0.5) * exposureTime),
    );
    return {
      timestamp: seconds * 1000,
      ...(page && { quad: applyHomographyToQuad(tableToFrame, paperOnTable) }),
      tableToFrame,
      motionBlur: path
        .slice(1)
        .reduce(
          (sum, p, s) => sum + Math.hypot(p.x - path[s].x, p.y - path[s].y),
          0,
        ),
      exposure: brightness * (1 + flicker * random.fork(100 + i).normal()),
    };
  });

  // Drawn with the first frame: many tests only want the true corners.
  let backdrop: { table: PixelImage; noiseTable: Float32Array } | undefined;
  const drawBackdrop = (): NonNullable<typeof backdrop> =>
    (backdrop ??= {
      table: drawSurface(surface, TABLE_PIXELS, random.fork(50)),
      noiseTable: Float32Array.from(
        { length: NOISE_TABLE_SIZE },
        random.fork(51).normal,
      ),
    });
  const lightAngle = random.fork(52).between(0, 2 * Math.PI);

  const render = (index: number): PixelImage => {
    const { timestamp, exposure, motionBlur } = truth[index];
    // Odd, so that one of them is the middle of the exposure.
    const count = Math.min(
      Math.max(SAMPLES, 2 * Math.ceil(motionBlur / 2) + 1),
      MAX_SAMPLES,
    );
    const { table, noiseTable } = drawBackdrop();
    const frameRandom = random.fork(1000 + index);
    // Each sample looks at one moment of the exposure through one spot of the
    // lens. A sunflower pattern spreads the spots evenly.
    const order = Array.from({ length: count }, (_, s) => (s * STRIDE) % count);
    const samples = order.map((moment, s) => {
      const seconds =
        timestamp / 1000 + (moment / (count - 1) - 0.5) * exposureTime;
      const radius = lensBlur * Math.SQRT2 * Math.sqrt((2 * s + 1) / count);
      const angle = s * 2.399963;
      return composeHomographies(
        translation(radius * Math.cos(angle), radius * Math.sin(angle)),
        invert(tableAt(seconds)),
      );
    });

    const light = new Float32Array(width * height * 3);
    const pageData = page?.image.data;
    const pageWidth = page?.image.width ?? 0;
    const pageHeight = page?.image.height ?? 0;
    const pageScaleX = pageWidth / paper.width;
    const pageScaleY = pageHeight / paper.height;
    const [halfWidth, halfHeight] = [paper.width / 2, paper.height / 2];
    const tableScale = TABLE_PIXELS / TABLE_SIZE;
    for (const h of samples) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const w = h[6] * px + h[7] * py + h[8];
          const tx = (h[0] * px + h[1] * py + h[2]) / w;
          const ty = (h[3] * px + h[4] * py + h[5]) / w;
          let data: ArrayLike<number> = table.data;
          let stride = TABLE_PIXELS;
          let u: number;
          let v: number;
          let uMax = TABLE_PIXELS - 1;
          let vMax = TABLE_PIXELS - 1;
          if (
            pageData &&
            Math.abs(tx) <= halfWidth &&
            Math.abs(ty) <= halfHeight
          ) {
            data = pageData;
            stride = pageWidth;
            u = (tx + halfWidth) * pageScaleX - 0.5;
            v = (ty + halfHeight) * pageScaleY - 0.5;
            uMax = pageWidth - 1;
            vMax = pageHeight - 1;
          } else {
            const [ux, vy] = [tx / TABLE_SIZE + 0.5, ty / TABLE_SIZE + 0.5];
            u = (ux - Math.floor(ux)) * TABLE_SIZE * tableScale - 0.5;
            v = (vy - Math.floor(vy)) * TABLE_SIZE * tableScale - 0.5;
          }
          // Bilinear, clamped at the border.
          u = Math.min(Math.max(u, 0), uMax);
          v = Math.min(Math.max(v, 0), vMax);
          const [u0, v0] = [u | 0, v | 0];
          const [fu, fv] = [u - u0, v - v0];
          const right = u0 < uMax ? 4 : 0;
          const below = v0 < vMax ? stride * 4 : 0;
          const i = (v0 * stride + u0) * 4;
          const o = (y * width + x) * 3;
          for (let c = 0; c < 3; c++) {
            const a = toLinear[data[i + c]];
            const b = toLinear[data[i + right + c]];
            const d = toLinear[data[i + below + c]];
            const e = toLinear[data[i + below + right + c]];
            const top = a + (b - a) * fu;
            const bottom = d + (e - d) * fu;
            light[o + c] += top + (bottom - top) * fv;
          }
        }
      }
    }

    const output = new Uint8ClampedArray(width * height * 4);
    const blotches =
      grain > 0
        ? drawBlotches(imageSize, grain, frameRandom.fork(1))
        : undefined;
    const [lx, ly] = [Math.cos(lightAngle), Math.sin(lightAngle)];
    const reach = (Math.abs(lx) * width + Math.abs(ly) * height) / 2;
    let noiseIndex = frameRandom.integer(0, NOISE_TABLE_SIZE - 1);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const along =
          ((x - width / 2) * lx + (y - height / 2) * ly) / reach / 2 + 0.5;
        const gain = (exposure * (1 - falloff * along)) / count;
        const o = (y * width + x) * 3;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          const value = light[o + c] * gain;
          // Photon noise grows with the light, read noise is always there.
          const deviation = noise * Math.sqrt(3.6e-5 + 4e-4 * value);
          const noisy =
            value +
            deviation * (blotches?.[y * width + x] ?? noiseTable[noiseIndex]);
          noiseIndex = (noiseIndex + 1) & (NOISE_TABLE_SIZE - 1);
          output[i + c] =
            toEncoded[Math.min(Math.max(Math.round(noisy * 4096), 0), 4096)];
        }
        output[i + 3] = 255;
      }
      // A random jump per row hides that the table repeats.
      noiseIndex = frameRandom.integer(0, NOISE_TABLE_SIZE - 1);
    }
    return { format: 'rgba8', width, height, data: output };
  };

  return {
    truth,
    focalLength: focal,
    pixelsPerMillimetre,
    render,
    frame: (index) =>
      createFrame(
        { type: 'pixels', pixels: render(index) },
        { timestamp: truth[index].timestamp },
      ),
    referenceToFrame: (referenceIndex, index) =>
      composeHomographies(
        invert(truth[referenceIndex].tableToFrame),
        truth[index].tableToFrame,
      ),
  };
};
