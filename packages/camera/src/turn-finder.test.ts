import { createTurnFinder } from './turn-finder';
import {
  compareTurns,
  LOOK_SIZE,
  type FoundTurn,
  type Turn,
  type TwoLooks,
} from './turn';

type Look = (x: number, y: number) => number;

/** A sheet with a heading on a table that gets darker to the right. */
const sheet: Look = (x, y) =>
  x > 6 && x < 26 && y > 4 && y < 28 ? (y < 9 && x < 18 ? 120 : 210) : 90 - x;

const looksOf = (
  look: Look,
  turn: Turn,
  { noise = 0, brighter = 0 } = {},
): TwoLooks => {
  const shown = new Float32Array(LOOK_SIZE ** 2);
  const held = new Float32Array(LOOK_SIZE ** 2);
  const last = LOOK_SIZE - 1;
  for (let y = 0; y < LOOK_SIZE; y++) {
    for (let x = 0; x < LOOK_SIZE; x++) {
      const value = look(x, y);
      shown[y * LOOK_SIZE + x] = value;
      const [hx, hy] = {
        0: [x, y],
        90: [y, last - x],
        180: [last - x, last - y],
        270: [last - y, x],
      }[turn];
      held[hy * LOOK_SIZE + hx] =
        value + brighter + noise * Math.sin(x * 12.9 + y * 78.2);
    }
  }
  return { shown, held };
};

describe('compareTurns', () => {
  it.each<Turn>([0, 90, 180, 270])('finds a turn of %i degrees', (turn) => {
    const candidates: readonly Turn[] = turn % 180 === 0 ? [0, 180] : [90, 270];
    expect(
      compareTurns(looksOf(sheet, turn, { noise: 2, brighter: 9 }), candidates),
    ).toMatchObject({ turn });
    expect(compareTurns(looksOf(sheet, turn), [0, 90, 180, 270])).toMatchObject(
      { turn, difference: 0 },
    );
  });

  it('does not guess on a blank, a dark or a symmetric picture', () => {
    const symmetric: Look = (x, y) => 100 + Math.hypot(x - 15.5, y - 15.5);
    [() => 200, () => 0, symmetric].forEach((look) =>
      expect(
        compareTurns(looksOf(look, 90, { noise: 0.5 }), [90, 270]),
      ).toBeUndefined(),
    );
  });

  it('does not take the lesser evil when nothing fits', () => {
    const { shown } = looksOf(sheet, 0);
    const { held } = looksOf((x, y) => (x * 37 + y * 91) % 200, 0);
    expect(compareTurns({ shown, held }, [90, 270])).toBeUndefined();
  });
});

describe('the turn finder', () => {
  const UPRIGHT = { width: 300, height: 400 };
  let looks: TwoLooks;
  let shown = UPRIGHT;
  let held = { width: 400, height: 300 };
  const lookAtBoth = vi.fn(() => looks);
  const setUp = (isWebKit = true) => {
    const told: Turn[] = [];
    const finder = createTurnFinder(
      { isWebKit, lookAtBoth },
      ({ turn }: FoundTurn) => told.push(turn),
    );
    return {
      told,
      finder,
      find: () =>
        finder.find(
          {
            videoWidth: shown.width,
            videoHeight: shown.height,
          } as HTMLVideoElement,
          {
            displayWidth: held.width,
            displayHeight: held.height,
          } as VideoFrame,
        ),
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    lookAtBoth.mockClear();
    looks = looksOf(sheet, 90);
    shown = UPRIGHT;
    held = { width: 400, height: 300 };
  });
  afterEach(() => vi.useRealTimers());

  it('compares nothing where frames are like the video, and does where they are not', () => {
    const { find } = setUp(false);
    held = UPRIGHT;
    expect(find()).toBe(0);
    expect(lookAtBoth).not.toHaveBeenCalled();
    held = { width: 400, height: 300 };
    expect(find()).toBe(90);
  });

  it('looks once a second', () => {
    const { find } = setUp();
    expect([find(), find(), find()]).toEqual([90, 90, 90]);
    expect(lookAtBoth).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    looks = looksOf(sheet, 270);
    expect(find()).toBe(270);
  });

  it('keeps what it knows through a blank picture, but not after a change', () => {
    const { finder, find } = setUp();
    expect(find()).toBe(90);
    looks = looksOf(() => 200, 90);
    vi.advanceTimersByTime(1000);
    expect(find()).toBe(90);

    finder.doubt();
    expect(find()).toBeUndefined();
    looks = looksOf(sheet, 270);
    vi.advanceTimersByTime(1000);
    expect(find()).toBe(270);
  });

  it('tells about a turn once, and again after a change or a doubt', () => {
    const { finder, find, told } = setUp();
    find();
    vi.advanceTimersByTime(1000);
    find();
    expect(told).toEqual([90]);
    looks = looksOf(sheet, 270);
    vi.advanceTimersByTime(1000);
    find();
    finder.doubt();
    find();
    expect(told).toEqual([90, 270, 270]);
  });

  it('forgets a turn when the sizes change', () => {
    const { find } = setUp();
    expect(find()).toBe(90);
    held = UPRIGHT;
    looks = looksOf(() => 200, 0);
    expect(find()).toBeUndefined();
    looks = looksOf(sheet, 180);
    vi.advanceTimersByTime(1000);
    expect(find()).toBe(180);
  });

  it('checks every frame for a while after the screen turned, because the camera follows late', () => {
    const { finder, find } = setUp();
    finder.doubt();
    expect(find()).toBe(90);
    looks = looksOf(sheet, 270);
    vi.advanceTimersByTime(30);
    expect(find()).toBe(270);
  });
});
