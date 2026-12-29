/**
 * What the exposure limit costs a person who holds still: the real rules of
 * the camera and of the session, with the delays of the measured phone. No
 * picture and no real time.
 */
import { createExposureControl } from '@stillscan/camera/exposure';
import { quadFromSize, type Quad } from '@stillscan/core';
import {
  createSessionSettings,
  createSessionState,
  isHeldByLight,
  reduceSession,
  type SessionEvent,
} from '@stillscan/session';
import { createExposureModel } from '@stillscan/testing';

const PICTURE = { width: 3072, height: 4080 };
/** Third visit to the phone: the first outline came 0.5 to 0.7 s after the start, the next ones every 0.2 s. */
const FIRST_DETECTION = 500;
const DETECTION = 200;

interface Visit {
  /** Milliseconds after the start at which the hand comes to rest. */
  readonly restsAt: number;
  /** What automatic mode needs for this light. */
  readonly product?: number;
  /** The exposure time the browser tells. */
  readonly told?: number;
  readonly maxTime?: number;
  /** The first of the camera's delays, so that each visit has others. */
  readonly turn?: number;
}

interface Outcome {
  /** From the first frame that shows the page at rest until a picture of it can be taken. */
  readonly stillToTaken: number;
  readonly isManual: boolean;
  /** Light on the page at the shutter, as a share of what automatic mode gives. */
  readonly light: number;
}

const DELAYS = [330, 480, 290, 440];

const visit = async ({
  restsAt,
  product = 9100,
  told = 8.3,
  maxTime,
  turn = 0,
}: Visit): Promise<Outcome> => {
  let time = 0;
  const now = (): number => time;
  const model = createExposureModel({
    now,
    product,
    delays: [...DELAYS.slice(turn), ...DELAYS.slice(0, turn)],
  });
  const control = createExposureControl({
    maxTime: maxTime ?? 1,
    now,
    onEvent: () => undefined,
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
  if (maxTime !== undefined) {
    control.restart();
  }
  const settings = createSessionSettings();
  let session = createSessionState();
  const send = (event: SessionEvent): boolean => {
    const { state, effects } = reduceSession(session, event, settings);
    session = state;
    return effects.some(({ type }) => type === 'capture');
  };
  send({ type: 'start-requested' });
  send({ type: 'started' });
  // The pictures of the page are at rest. This is about the light alone.
  send({ type: 'movement-measured', isMoving: false });
  const quadAt = (at: number): Quad => {
    // Back and forth until the hand rests, then still.
    const offset = at < restsAt ? 250 * Math.sin(at / 120) : 0;
    const { topLeft, topRight, bottomRight, bottomLeft } = quadFromSize({
      width: 2000,
      height: 2828,
    });
    const move = ({ x, y }: { readonly x: number; readonly y: number }) => ({
      x: x + 500,
      y: y + 600 + offset,
    });
    return {
      topLeft: move(topLeft),
      topRight: move(topRight),
      bottomRight: move(bottomRight),
      bottomLeft: move(bottomLeft),
    };
  };
  let firstStill: number | undefined;
  for (time = FIRST_DETECTION - DETECTION; time < 15_000;) {
    const takenAt = time;
    const page = model.brightness();
    const picture = model.brightness(0.7);
    // The result is there when the next frame is looked at.
    time += DETECTION;
    control.measure({
      at: takenAt,
      page,
      picture,
      demand: isHeldByLight(session, settings) ? 'waiting' : 'aiming',
    });
    await Promise.resolve();
    await Promise.resolve();
    send({ type: 'light-changing', isChanging: control.isChanging() });
    if (takenAt >= restsAt) {
      firstStill ??= takenAt;
    }
    const isTrue = takenAt >= control.validFrom();
    if (
      send({
        type: 'observed',
        time: takenAt,
        detection: { found: true, confidence: 1, quad: quadAt(takenAt) },
        pictureSize: PICTURE,
        ...(isTrue && { brightness: page }),
      })
    ) {
      // Frames of another exposure do not count, so the picture may wait a little longer.
      time = Math.max(time, control.validFrom());
      const { time: t, iso, isAutomatic } = model.state();
      return {
        stillToTaken: time - (firstStill ?? takenAt),
        isManual: control.exposure().mode === 'manual',
        light: isAutomatic ? 1 : (t * iso) / product,
      };
    }
  }
  throw new Error('no picture');
};

/** What the limit adds in milliseconds, for hands that rest at different times. */
const added = async (options: Omit<Visit, 'restsAt'>, restsAt: number) => {
  const all = await Promise.all(
    [0, 1, 2, 3].flatMap((turn) =>
      [0, 50, 100, 150].map(async (later) => {
        const rest = { restsAt: restsAt + later, turn };
        const without = await visit(rest);
        const limited = await visit({ ...rest, maxTime: 10, ...options });
        expect(limited.light).toBeGreaterThan(1 / 1.45);
        expect(limited.light).toBeLessThan(1.45);
        return {
          total: limited.stillToTaken,
          time: limited.stillToTaken - without.stillToTaken,
          isManual: limited.isManual,
        };
      }),
    ),
  );
  return {
    total: Math.max(...all.map(({ total }) => total)),
    most: Math.max(...all.map(({ time }) => time)),
    isManual: all.every(({ isManual }) => isManual),
  };
};

describe('the time a person holds still with an exposure limit', () => {
  it.each([
    // The lamp of the measured evening, dim light, daylight, and a first guess that is far off.
    [9100, 8.3],
    [40_000, 33],
    [200, 1.5],
    [9100, 1.5],
  ])(
    'is the same once the camera ran for a moment (%d, %d)',
    async (product, told) => {
      expect(await added({ product, told }, 3000)).toEqual({
        total: 600,
        most: 0,
        isManual: true,
      });
    },
  );

  it.each([
    [9100, 8.3],
    [40_000, 33],
    [200, 1.5],
  ])(
    'grows by 0.6 s when the page lies still from the start (%d, %d)',
    async (product, told) => {
      expect(await added({ product, told }, 0)).toEqual({
        total: 1200,
        most: 600,
        isManual: true,
      });
    },
  );

  it('grows by 1.2 s when the first guess is far off as well, and the picture is taken in automatic mode', async () => {
    expect(await added({ product: 9100, told: 1.5 }, 0)).toEqual({
      total: 1800,
      most: 1200,
      isManual: false,
    });
  });
});
