import {
  createExposureModel,
  type ExposureModelOptions,
} from '@stillscan/testing';
import {
  createExposureControl,
  type ExposureEvent,
  type LightReading,
} from './exposure-control';
import type { ExposureLimits } from './exposure-rules';

const LIMITS: ExposureLimits = {
  time: { min: 0.026, max: 16_000 },
  iso: { min: 21, max: 5333 },
};
/** Paper gives back this much more than the picture does on average. */
const DESK = 0.4;
/** The measured phone finds a page five times a second. */
const INTERVAL = 200;

interface SetUpOptions extends Omit<ExposureModelOptions, 'now'> {
  readonly maxTime?: number;
  readonly told?: number;
  /** When the camera tells what it can do. */
  readonly limitsAfter?: number;
}

const setUp = ({
  maxTime = 10,
  told = 8.3,
  limitsAfter = 0,
  ...options
}: SetUpOptions = {}) => {
  let time = 0;
  const now = (): number => time;
  const model = createExposureModel({ now, ...options });
  const events: ExposureEvent[] = [];
  const control = createExposureControl({
    maxTime,
    now,
    onEvent: (event) => events.push(event),
    port: {
      limits: () => (time >= limitsAfter ? LIMITS : undefined),
      toldTime: () => told,
      set: model.set,
      setAutomatic: model.setAutomatic,
    },
  });
  /** What the page and the whole picture give back; without a page only the desk. */
  let view: {
    readonly page?: number;
    readonly picture: number;
    readonly demand?: LightReading['demand'];
  } = {
    page: 1,
    picture: 0.7,
  };
  const read = (): LightReading => ({
    at: time,
    picture: model.brightness(view.picture),
    ...(view.demand && { demand: view.demand }),
    ...(view.page !== undefined && { page: model.brightness(view.page) }),
  });
  const run = async (milliseconds: number): Promise<void> => {
    const end = time + milliseconds;
    while (time < end) {
      time += INTERVAL;
      control.measure(read());
      // Lets the camera's answers in.
      await Promise.resolve();
      await Promise.resolve();
    }
  };
  /** Light of the page as a share of what automatic mode gives it. */
  const light = (): number => {
    const { time: t, iso } = model.state();
    return (t * iso) / product;
  };
  let { product = 9100 } = options;
  control.restart();
  return {
    model,
    control,
    events,
    run,
    light,
    now,
    show: (next: typeof view) => {
      view = next;
    },
    setProduct: (next: number) => {
      product = next;
      model.setProduct(next);
    },
  };
};

describe('the exposure limit', () => {
  it.each([
    ['under a lamp', 9100, 8.3],
    ['in dim light', 26_000, 33],
    ['in daylight', 150, 1.5],
    ['with a wrong guess, too dark', 40_000, 1.5],
    ['with a wrong guess, too bright', 150, 33],
    ['without any hint', 3000, undefined],
  ])('gets as bright as automatic %s', async (_, product, told) => {
    const { run, light, control, model, events } = setUp({
      product,
      ...(told !== undefined && { told }),
    });
    await run(5000);
    expect(control.isChanging()).toBe(false);
    expect(control.exposure().mode).toBe('manual');
    expect(model.state().isAutomatic).toBe(false);
    expect(light()).toBeGreaterThan(1 / 1.45);
    expect(light()).toBeLessThan(1.45);
    // No pumping: from then on nothing changes.
    const count = events.length;
    await run(10_000);
    expect(events).toHaveLength(count);
  });

  it('keeps to the limit where the ISO is enough', async () => {
    const { run, control } = setUp({ maxTime: 5 });
    await run(4000);
    expect(control.exposure().exposureTime).toBe(5);
  });

  it('changes nothing where a page cannot set the exposure', async () => {
    const { run, control, model, events } = setUp({ limitsAfter: Infinity });
    await run(6000);
    expect(model.requests).toEqual([]);
    expect(events).toEqual([]);
    expect(control.exposure()).toEqual({ mode: 'automatic' });
    expect(control.isChanging()).toBe(false);
  });

  it('begins when the camera tells late what it can do', async () => {
    const { run, control } = setUp({ limitsAfter: 1800 });
    await run(1600);
    expect(control.exposure().mode).toBe('automatic');
    await run(3000);
    expect(control.exposure()).toMatchObject({ mode: 'manual' });
  });

  it('follows the light in few steps, and gives a longer time where it has to', async () => {
    const { run, light, control, events, setProduct } = setUp();
    await run(4000);
    const before = events.length;
    setProduct(45_000);
    await run(3000);
    expect(control.exposure().exposureTime).toBeGreaterThan(10);
    expect(light()).toBeGreaterThan(1 / 1.45);
    expect(events.length - before).toBeLessThanOrEqual(3);
    setProduct(400);
    await run(4000);
    expect(control.exposure().exposureTime).toBeLessThan(10);
    expect(light()).toBeLessThan(1.45);
  });

  it.each([
    [2, 1],
    [5, 1],
    [1 / 3, 2],
    [1 / 20, 2],
  ])(
    'is right again soon after the light changes (%d times the exposure)',
    async (factor, changes) => {
      const { run, light, control, events, setProduct } = setUp();
      await run(4000);
      const before = events.length;
      setProduct(9100 * factor);
      let took = 0;
      do {
        await run(INTERVAL);
        took += INTERVAL;
      } while (control.isChanging());
      expect(took).toBeLessThanOrEqual(1000 * changes);
      expect(events.length - before).toBe(changes);
      expect(light()).toBeGreaterThan(1 / 1.45);
      expect(light()).toBeLessThan(1.45);
    },
  );

  it('ignores a small change of the light', async () => {
    const { run, events, setProduct } = setUp();
    await run(4000);
    const before = events.length;
    setProduct(9100 * 1.15);
    await run(3000);
    expect(events).toHaveLength(before);
  });

  it('does not take a page for light', async () => {
    const { run, events, show, setProduct } = setUp();
    show({ picture: DESK });
    await run(4000);
    const before = events.length;
    show({ page: 1, picture: 0.8 });
    await run(2000);
    show({ picture: DESK });
    await run(2000);
    // Another page, which is darker.
    show({ page: 0.7, picture: 0.6 });
    await run(2000);
    expect(events).toHaveLength(before);
    // But the lamp counts, also without a page.
    show({ picture: DESK });
    setProduct(9100 * 12);
    await run(3000);
    expect(events.length).toBeGreaterThan(before);
  });

  it('does not take a hand that passes by for light', async () => {
    const { run, events, show } = setUp();
    await run(4000);
    const before = events.length;
    show({ page: 0.4, picture: 0.3 });
    await run(INTERVAL);
    show({ page: 1, picture: 0.7 });
    await run(2000);
    expect(events).toHaveLength(before);
  });

  it.each([
    [8.3, 9100],
    [33, 26_000],
  ])(
    'gives up when the picture does not follow (%d, %d)',
    async (told, product) => {
      const { run, control, events, model, show } = setUp({
        behaviour: 'ignores',
        told,
        product,
      });
      await run(2000);
      // As bright as before: a lucky guess looks the same.
      expect(control.exposure().isConfirmed).toBe(false);
      show({ page: 1, picture: 0.7, demand: 'none' });
      await run(2000);
      expect(events.at(-1)).toEqual({ type: 'given-up', reason: 'no-effect' });
      expect(control.exposure()).toEqual({ mode: 'automatic' });
      expect(model.requests.at(-1)).toBeUndefined();
      // For the rest of the session, also after a restart.
      const count = events.length;
      control.restart();
      await run(4000);
      expect(events).toHaveLength(count);
    },
  );

  it('gives up when the camera refuses', async () => {
    const { run, events, model, control } = setUp({ behaviour: 'refuses' });
    await run(2000);
    expect(events.at(-1)).toEqual({
      type: 'given-up',
      reason: 'refused',
      detail: 'Error: refused',
    });
    expect(model.requests.at(-1)).toBeUndefined();
    expect(control.isChanging()).toBe(false);
  });

  it('goes back to automatic and measures anew, faster than the first time', async () => {
    const { run, control, model, events, setProduct } = setUp();
    await run(4000);
    control.suspend();
    expect(control.exposure()).toEqual({ mode: 'automatic' });
    await run(1000);
    expect(model.state().isAutomatic).toBe(true);
    setProduct(8000);
    const before = events.length;
    control.restart();
    await run(1600);
    expect(control.exposure().mode).toBe('manual');
    expect(control.isChanging()).toBe(false);
    expect(events.length - before).toBe(1);
  });

  it('tries once whether the camera follows, after the first picture', async () => {
    const { run, control, events, light, show } = setUp();
    await run(3000);
    expect(events).toHaveLength(1);
    expect(control.exposure().isConfirmed).toBe(false);
    show({ page: 1, picture: 0.7, demand: 'none' });
    await run(4000);
    expect(control.exposure().isConfirmed).toBe(true);
    expect(light()).toBeGreaterThan(1 / 1.45);
    // Darker, and back.
    expect(events).toHaveLength(3);
    await run(4000);
    expect(events).toHaveLength(3);
  });

  it('does not measure the light from before the torch', async () => {
    const { run, control, model } = setUp();
    await run(INTERVAL);
    // Still automatic. The torch is on, and the camera starts over.
    control.restart();
    await run(400);
    expect(model.requests).toEqual([]);
    await run(400);
    expect(control.exposure().mode).toBe('manual');
  });

  it('does not keep a picture waiting for long', async () => {
    const { run, control, show } = setUp({ told: 1.5 });
    show({ page: 1, picture: 0.7, demand: 'waiting' });
    await run(400);
    expect(control.isChanging()).toBe(true);
    await run(800);
    expect(control.isChanging()).toBe(false);
    expect(control.exposure().mode).toBe('automatic');
  });

  it('takes a picture in automatic mode while a good exposure is not found', async () => {
    const { run, control, model, now } = setUp({ told: 1.5 });
    await run(600);
    expect(control.isChanging()).toBe(true);
    control.settle();
    expect(control.exposure()).toEqual({ mode: 'automatic' });
    expect(control.validFrom()).toBeLessThanOrEqual(now() + 400);
    expect(model.requests.at(-1)).toBeUndefined();
  });
});
