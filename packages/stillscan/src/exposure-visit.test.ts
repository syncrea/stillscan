/**
 * A whole visit with the exposure limit, like the fifth one in
 * docs/device-lab.md: pages one after the other, and in between the phone is
 * lowered to something dark. The real rules of the camera and of the session,
 * with the delays and the highlights of the measured phone. No picture and no
 * real time.
 */
import { createExposureControl } from '@stillscan/camera/exposure';
import { mapQuad, quadFromSize, type Quad } from '@stillscan/core';
import {
  createSessionSettings,
  createSessionState,
  isHeldByLight,
  reduceSession,
  type SessionEvent,
} from '@stillscan/session';
import { createExposureModel } from '@stillscan/testing';

/** Of light: how much the page and the whole picture give back, as a share of white paper. */
interface View {
  readonly page?: number;
  readonly picture: number;
}

interface Step extends View {
  readonly name: string;
  /** How long to look at it. A page is looked at until it is taken. */
  readonly duration?: number;
  /** Time multiplied by ISO that automatic mode needs from here on. */
  readonly product?: number;
  /** The phone is turned, so the camera measures anew. */
  readonly isTurned?: boolean;
}

interface Shot {
  readonly name: string;
  /** Stored brightness of the page in the first frame of the picture. */
  readonly brightness: number;
  /** What automatic mode would have given. */
  readonly automatic: number;
  /** Milliseconds. Left out in automatic mode. */
  readonly exposureTime?: number;
  /** From the first frame that shows the page at rest. */
  readonly stillToTaken: number;
  /** Exposure changes since the last picture. */
  readonly changes: number;
}

const DETECTION = 200;
/** A page comes into view and rests after this long. */
const ARRIVAL = 400;
/** Nothing is looked at while a page is made. */
const PROCESSING = 1200;
/** The light of the fifth visit, as far as its pictures tell: 10 300 to 13 100. */
const LAMP = 11_800;
const PICTURE = { width: 3072, height: 4080 };

const WHITE: View = { page: 1, picture: 0.7 };
const LOWERED: Step = { name: 'lowered', picture: 0.03, duration: 2000 };

const quadAt = (offset: number): Quad =>
  mapQuad(quadFromSize({ width: 2000, height: 2828 }), ({ x, y }) => ({
    x: x + 500,
    y: y + 600 + offset,
  }));

const visit = async (
  steps: readonly Step[],
  {
    maxTime = 10,
    told = 8.3,
    delays = [330, 480, 290, 440],
  }: {
    readonly maxTime?: number;
    readonly told?: number;
    readonly delays?: readonly number[];
  } = {},
): Promise<readonly Shot[]> => {
  let time = 0;
  let product = LAMP;
  const now = (): number => time;
  const model = createExposureModel({ now, product, delays });
  const automatic = createExposureModel({ now });
  let changes = 0;
  const control = createExposureControl({
    maxTime,
    now,
    onEvent: () => {
      changes++;
    },
    port: {
      limits: () => ({
        time: { min: 0.026, max: 16_000 },
        iso: { min: 21, max: 5333 },
      }),
      toldTime: () => told,
      set: model.set,
      setAutomatic: model.setAutomatic,
    },
  });
  control.restart();
  const settings = createSessionSettings();
  let session = createSessionState();
  const send = (event: SessionEvent): number | undefined => {
    const { state, effects } = reduceSession(session, event, settings);
    session = state;
    return effects.find((effect) => effect.type === 'capture')?.captureId;
  };
  send({ type: 'start-requested' });
  send({ type: 'started' });
  // The pictures of the page are at rest. This is about the light alone.
  send({ type: 'movement-measured', isMoving: false });

  /** One look at the picture. Answers whether it set off the shutter. */
  const look = async (view: View, offset: number) => {
    const takenAt = time;
    const page =
      view.page === undefined ? undefined : model.brightness(view.page);
    const picture = model.brightness(view.picture);
    // The result is there when the next frame is looked at.
    time += DETECTION;
    control.measure({
      at: takenAt,
      picture,
      ...(page !== undefined && { page }),
      demand: session.scanner.autoCapture.isWaitingForChange
        ? 'none'
        : isHeldByLight(session, settings)
          ? 'waiting'
          : 'aiming',
    });
    await Promise.resolve();
    await Promise.resolve();
    send({ type: 'light-changing', isChanging: control.isChanging() });
    return send({
      type: 'observed',
      time: takenAt,
      detection:
        page === undefined
          ? { found: false }
          : { found: true, confidence: 1, quad: quadAt(offset) },
      pictureSize: PICTURE,
      ...(takenAt >= control.validFrom() &&
        page !== undefined && { brightness: page }),
    });
  };

  const shots: Shot[] = [];
  let changesBefore = 0;
  for (const step of steps) {
    if (step.product !== undefined) {
      product = step.product;
      model.setProduct(product);
    }
    if (step.isTurned) {
      control.restart();
    }
    const from = time;
    if (step.page === undefined) {
      while (time < from + (step.duration ?? 0)) {
        await look(step, 0);
      }
      continue;
    }
    let captureId: number | undefined;
    while (captureId === undefined) {
      if (time > from + 10_000) {
        throw new Error(`no picture of ${step.name}`);
      }
      captureId = await look(step, Math.max(from + ARRIVAL - time, 0) * 2);
    }
    control.settle();
    // Frames of another exposure do not count.
    time = Math.max(time, control.validFrom());
    const { exposureTime } = control.exposure();
    shots.push({
      name: step.name,
      brightness: model.brightness(step.page),
      automatic: automatic.brightness(step.page),
      ...(exposureTime !== undefined && { exposureTime }),
      stillToTaken: time - (from + ARRIVAL),
      changes: changes - changesBefore,
    });
    changesBefore = changes;
    send({ type: 'picture-taken', captureId });
    time += PROCESSING;
    send({ type: 'capture-ended', captureId });
    send({ type: 'resumed', time });
    // The hand stays a moment longer.
    await look(step, 0);
    await look(step, 0);
  }
  return shots;
};

/** The visit in which 12 of 18 pages came out too bright. */
const VISIT: readonly Step[] = [
  { name: 'table', picture: 0.4, duration: 1000 },
  { name: 'first page', ...WHITE },
  LOWERED,
  { name: 'next page', ...WHITE },
  LOWERED,
  { name: 'darker page', page: 0.75, picture: 0.5 },
  LOWERED,
  { name: 'page on a white table', page: 1, picture: 0.98 },
  LOWERED,
  { name: 'coloured page', page: 0.6, picture: 0.45 },
  LOWERED,
  { name: 'page after it', ...WHITE },
  { ...LOWERED, isTurned: true },
  { name: 'page after a turn', ...WHITE },
  LOWERED,
  { name: 'lamp on', ...WHITE, product: LAMP / 4 },
  LOWERED,
  { name: 'lamp off', ...WHITE, product: LAMP },
  LOWERED,
  { name: 'last page', ...WHITE },
];

describe('a visit with the exposure limit', () => {
  it.each([
    [10, [330, 480, 290, 440]],
    [10, [480, 490, 490, 480]],
    [5, [330, 480, 290, 440]],
    [5, [290, 300, 440, 310]],
  ])(
    'burns out no page and keeps to %d ms, with delays of %j',
    async (maxTime, delays) => {
      const shots = await visit(VISIT, { maxTime, delays });
      expect(shots).toHaveLength(10);
      for (const { name, ...shot } of shots) {
        expect(shot.brightness, name).toBeLessThan(
          Math.max(0.78, shot.automatic + 0.05),
        );
        expect(shot.brightness, name).toBeGreaterThan(shot.automatic - 0.12);
        expect(shot.exposureTime, name).toBe(maxTime);
        expect(shot.stillToTaken, name).toBeLessThanOrEqual(1000);
      }
      // Two of them for the turn, two for the lamp, two for the first page.
      const changes = shots.reduce((sum, shot) => sum + shot.changes, 0);
      expect(changes).toBeLessThanOrEqual(7);
    },
  );
});
