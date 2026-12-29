import {
  distance,
  quadToPoints,
  mapQuad,
  type Detection,
  type Quad,
} from '@stillscan/core';
import { createRandom } from '@stillscan/testing';
import { cornersAt, trackCorners, type CornerTrack } from './tracking';

const INTERVAL = 1000 / 6;
const PAGE: Quad = {
  topLeft: { x: 200, y: 300 },
  topRight: { x: 900, y: 310 },
  bottomRight: { x: 910, y: 1300 },
  bottomLeft: { x: 190, y: 1290 },
};
const PAGE_SIZE = 1220;

const shifted = (x: number): Quad =>
  mapQuad(PAGE, (p) => ({ x: p.x + x, y: p.y }));

const found = (quad: Quad): Detection => ({
  found: true,
  quad,
  confidence: 0.9,
});

const farthest = (a: Quad, b: Quad): number =>
  Math.max(...quadToPoints(a).map((p, i) => distance(p, quadToPoints(b)[i])));

/** Feeds detections at the phone's pace and draws 60 pictures a second. */
const simulate = (detections: readonly Detection[]) => {
  let track: CornerTrack | undefined;
  return detections.map((detection, i) => {
    const time = i * INTERVAL;
    track = trackCorners(track, detection, time);
    const drawn = track;
    return Array.from({ length: 10 }, (_, k) =>
      drawn ? cornersAt(drawn, time + k * (1000 / 60)) : undefined,
    );
  });
};

const isQuad = (quad: Quad | undefined): quad is Quad => quad !== undefined;

describe('trackCorners', () => {
  it('glides on until the next detection when they are far apart', () => {
    const still = trackCorners(undefined, found(PAGE), 0);
    const moving = trackCorners(still, found(shifted(300)), 500, 170);
    const x = (time: number): number =>
      moving ? cornersAt(moving, time).topLeft.x - 200 : 0;
    expect(x(700)).toBeGreaterThan(150);
    // With the usual glide it would have stopped long ago.
    expect(x(900) - x(700)).toBeGreaterThan(50);
    expect(x(2000)).toBeCloseTo(300, 0);
  });

  it('stays calm while the detections jitter', () => {
    const random = createRandom(1);
    const jitter = PAGE_SIZE * 0.002;
    const noisy = Array.from({ length: 60 }, () =>
      mapQuad(PAGE, ({ x, y }) => ({
        x: x + jitter * random.normal(),
        y: y + jitter * random.normal(),
      })),
    );
    const drawn = simulate(noisy.map(found)).flat().filter(isQuad).slice(50);
    const deviation = (quads: readonly Quad[]): number =>
      Math.sqrt(
        quads.reduce((sum, quad) => sum + (quad.topLeft.x - 200) ** 2, 0) /
          quads.length,
      );
    expect(deviation(drawn)).toBeLessThan(deviation(noisy) * 0.5);
  });

  it('is on the page within a fifth of a second after a jump', () => {
    const [before, , after] = [found(PAGE), 0, found(shifted(150))];
    const pictures = simulate([before, before, after, after])[2];
    expect(farthest(pictures[0] ?? PAGE, PAGE)).toBeLessThan(1);
    expect(farthest(pictures[9] ?? PAGE, shifted(150))).toBeLessThan(15);
  });

  it('keeps up with a steady movement without stuttering', () => {
    // A third of the page per second.
    const step = (PAGE_SIZE / 3) * (INTERVAL / 1000);
    const drawn = simulate(
      Array.from({ length: 12 }, (_, i) => found(shifted(i * step))),
    );
    const last = drawn[11][9];
    expect(last && farthest(last, shifted(11 * step))).toBeLessThan(step * 0.2);
    const xs = drawn.flat().map((quad) => quad?.topLeft.x ?? NaN);
    xs.slice(1).forEach((x, i) => expect(x).toBeGreaterThanOrEqual(xs[i]));
  });

  it('follows a slow drift and does not stick to the old place', () => {
    const drawn = simulate(
      Array.from({ length: 40 }, (_, i) => found(shifted(i * 2))),
    );
    const last = drawn[39][9];
    expect(last && farthest(last, shifted(78))).toBeLessThan(12);
  });

  it('survives two missed detections and drops at the third', () => {
    const miss: Detection = { found: false };
    const page = found(PAGE);
    const drawn = simulate([page, miss, miss, page, miss, miss, miss, miss]);
    expect(drawn.map(([quad]) => quad !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('drops earlier when detections come slowly', () => {
    const miss: Detection = { found: false };
    const track = trackCorners(undefined, found(PAGE), 0);
    const once = trackCorners(track, miss, 400);
    expect(once).toBeDefined();
    expect(trackCorners(once, miss, 800)).toBeUndefined();
  });

  it('starts where the page is, without gliding in', () => {
    const track = trackCorners(undefined, found(PAGE), 5);
    expect(track && cornersAt(track, 5)).toEqual(PAGE);
    expect(trackCorners(undefined, { found: false }, 5)).toBeUndefined();
  });
});
