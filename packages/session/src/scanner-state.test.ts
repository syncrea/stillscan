import {
  mapQuad,
  quadFromPoints,
  type Detection,
  type PageInfo,
  type Quad,
} from '@stillscan/core';
import {
  createSessionState,
  reduceSession,
  type ScannerState,
  type SessionEffect,
  type SessionEvent,
} from './scanner-state';
import {
  createSessionSettings,
  type SessionSettingsOverrides,
} from './settings';
import type { PageSignature } from './signature';
import type { Observation } from './tracking';

const PICTURE = { width: 2160, height: 3840 };
/** The measured phone: about six detections a second. */
const INTERVAL = 167;

/** An A4 page seen from straight above; its width and place as shares of the picture's width. */
const pageAt = (width = 0.8, dx = 0, dy = 0): Quad => {
  const w = (width * PICTURE.width) / 2;
  const h = w * Math.SQRT2;
  const [cx, cy] = [
    PICTURE.width * (0.5 + dx),
    PICTURE.height / 2 + PICTURE.width * dy,
  ];
  return quadFromPoints([
    { x: cx - w, y: cy - h },
    { x: cx + w, y: cy - h },
    { x: cx + w, y: cy + h },
    { x: cx - w, y: cy + h },
  ]);
};

/** The same page with its far edge shortened, as if tilted. */
const tiltedPage = (): Quad => ({
  ...pageAt(),
  topLeft: { x: 600, y: 1100 },
  topRight: { x: 1560, y: 1100 },
});

/** Stripes: two different directions look unrelated. */
const stripes = (direction: 'rows' | 'diagonal'): PageSignature =>
  Array.from({ length: 24 * 24 }, (_, i) => {
    const [row, column] = [Math.floor(i / 24), i % 24];
    const position = direction === 'rows' ? row : row + column;
    return position % 6 < 3 ? 0.1 : -0.1;
  });
const FIRST_PAGE = stripes('rows');
const SECOND_PAGE = stripes('diagonal');

/** Repeatable noise between -1 and 1. */
const noise = (index: number): number =>
  2 * (Math.abs(Math.sin(index * 127.1) * 43758.5453) % 1) - 1;

const jitter = (quad: Quad, amount: number, seed: number): Quad => {
  let index = seed * 8;
  const shift = (): number => noise(index++) * amount * PICTURE.width;
  return mapQuad(quad, ({ x, y }) => ({ x: x + shift(), y: y + shift() }));
};

const pageInfo = (id: string): PageInfo => ({
  id,
  source: { type: 'import' },
  isDetected: true,
  quad: pageAt(),
  sourceSize: PICTURE,
  proportions: { aspectRatio: Math.SQRT1_2, format: 'a-series' },
  rotation: 0,
  size: { width: 1728, height: 2444 },
  enhancement: { preset: 'colour' },
});

type View = Partial<Omit<Observation, 'detection' | 'time'>> & {
  readonly quad?: Quad;
};

/** Runs a session as the SDK would, with a clock that only the scene moves. */
const createScene = (
  overrides: SessionSettingsOverrides = {},
  options?: Parameters<typeof createSessionState>[0],
) => {
  const settings = createSessionSettings(overrides);
  let state = createSessionState(options);
  let time = 1000;
  const effects: SessionEffect[] = [];
  const hints: string[] = [];
  const send = (event: SessionEvent): readonly SessionEffect[] => {
    const result = reduceSession(state, event, settings);
    state = result.state;
    effects.push(...result.effects);
    const { hint } = state.scanner;
    if (hint && hint !== hints[hints.length - 1]) {
      hints.push(hint);
    }
    return result.effects;
  };
  const see = (
    { quad, ...rest }: View,
    interval = INTERVAL,
  ): readonly SessionEffect[] => {
    time += interval;
    const detection: Detection = quad
      ? { found: true, quad, confidence: 0.9 }
      : { found: false };
    return send({
      type: 'observed',
      time,
      detection,
      pictureSize: PICTURE,
      brightness: 0.7,
      ...rest,
    });
  };
  return {
    send,
    see,
    /** Shows the same view for a number of detections. */
    hold: (view: View | ((index: number) => View), count: number): void => {
      for (let i = 0; i < count; i++) {
        see(typeof view === 'function' ? view(i) : view);
      }
    },
    /** The pictures of the page are at rest, unless a test says otherwise. */
    start: (): void => {
      send({ type: 'start-requested' });
      send({ type: 'started' });
      send({ type: 'movement-measured', isMoving: false });
    },
    takePicture: (): void => {
      const captures = effects.filter(({ type }) => type === 'capture');
      send({ type: 'picture-taken', captureId: captures.length });
    },
    endCapture: (error?: 'capture-failed'): void => {
      const captures = effects.filter(({ type }) => type === 'capture');
      send({ type: 'capture-ended', captureId: captures.length, error });
    },
    scanner: (): ScannerState => state.scanner,
    captures: () => effects.filter((effect) => effect.type === 'capture'),
    released: () =>
      effects.flatMap((effect) =>
        effect.type === 'release-pages' ? effect.ids : [],
      ),
    hints,
  };
};

const createRunningScene = (
  ...args: Parameters<typeof createScene>
): ReturnType<typeof createScene> => {
  const scene = createScene(...args);
  scene.start();
  return scene;
};

describe('hints', () => {
  const off = { isAutoCaptureEnabled: false };

  it('leads from an empty desk over the approach to ready', () => {
    const scene = createRunningScene({}, off);
    scene.hold({}, 8);
    scene.hold((i) => ({ quad: pageAt(0.3 + i * 0.005) }), 10);
    scene.hold((i) => ({ quad: pageAt(0.4 + i * 0.05) }), 9);
    scene.hold({ quad: pageAt() }, 12);
    expect(scene.hints).toEqual(['no-page', 'too-far', 'hold-still', 'ready']);
  });

  it('reports only the most important of several problems', () => {
    const scene = createRunningScene({}, off);
    scene.hold({ quad: pageAt(0.3), brightness: 0.1 }, 6);
    expect(scene.scanner().hint).toBe('too-dark');
    // Dark and nothing in view: `no-page` comes first.
    scene.hold({ brightness: 0.1 }, 10);
    expect(scene.scanner().hint).toBe('no-page');
  });

  it.each([
    ['too-tilted', { quad: tiltedPage() }],
    ['page-cut-off', { quad: pageAt(0.8, 0.1) }],
    ['too-dark', { quad: pageAt(), brightness: 0.2 }],
    ['too-far', { quad: pageAt(0.4) }],
  ] as const)('reports %s', (hint, view) => {
    const scene = createRunningScene();
    scene.hold(view, 20);
    expect(scene.scanner().hint).toBe(hint);
    expect(scene.captures()).toEqual([]);
  });

  it('captures a dark page when its picture has little noise', () => {
    // As measured on an iPhone 17 Pro in a dim room.
    const view = { quad: pageAt(), brightness: 0.24 };
    const scene = createRunningScene();
    scene.hold(view, 10);
    expect(scene.scanner().hint).toBe('too-dark');
    scene.hold({ ...view, noise: 0.03 }, 10);
    expect(scene.captures()).toEqual([]);
    scene.hold({ ...view, noise: 0.0085 }, 10);
    expect(scene.captures()).toHaveLength(1);
  });

  it('calls a page that is nearly black too dark, whatever the noise', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(), brightness: 0.1, noise: 0.002 }, 20);
    expect(scene.scanner().hint).toBe('too-dark');
    expect(scene.captures()).toEqual([]);
  });

  it('does not flicker around a limit', () => {
    const scene = createRunningScene({}, off);
    scene.hold(
      (i) => ({ quad: pageAt(), brightness: i % 6 < 3 ? 0.24 : 0.28 }),
      60,
    );
    expect(scene.hints).toEqual(['too-dark']);
  });

  it('does not flash no-page when a detection fails now and then', () => {
    const scene = createRunningScene({}, off);
    scene.hold((i) => (i % 5 === 4 ? {} : { quad: pageAt() }), 40);
    expect(scene.hints).toEqual(['hold-still', 'ready']);
  });

  it('says no-page soon after the page is really gone, even with slow detections', () => {
    const scene = createRunningScene({}, off);
    scene.hold({ quad: pageAt() }, 12);
    scene.see({}, 600);
    expect(scene.scanner().hint).toBe('ready');
    scene.see({}, 600);
    expect(scene.scanner().hint).toBe('no-page');
  });

  it('keeps a hint readable for its minimum duration', () => {
    const scene = createRunningScene({ hints: { minDuration: 2000 } }, off);
    scene.see({ quad: pageAt(0.4) });
    scene.hold({ quad: pageAt() }, 11);
    expect(scene.scanner().hint).toBe('too-far');
    scene.see({ quad: pageAt() });
    expect(scene.scanner().hint).toBe('ready');
  });
});

describe('automatic capture', () => {
  it('captures once after a shaky approach and a calm hold', () => {
    const scene = createRunningScene();
    scene.hold((i) => ({ quad: pageAt(0.5 + i * 0.05) }), 7);
    expect(scene.captures()).toEqual([]);
    const progress: number[] = [];
    for (let i = 0; i < 6 && scene.captures().length === 0; i++) {
      scene.see({ quad: jitter(pageAt(), 0.004, i) });
      progress.push(scene.scanner().autoCapture.progress);
    }
    expect(scene.captures()).toMatchObject([
      { trigger: 'auto', captureId: 1, quad: expect.anything() },
    ]);
    expect(scene.scanner().status).toBe('capturing');
    // Rises evenly, then starts over with the capture.
    const rising = progress.slice(0, -1);
    expect(rising).toEqual([...rising].sort((a, b) => a - b));
    expect(rising[rising.length - 1]).toBeGreaterThan(0.5);
    expect(progress[progress.length - 1]).toBe(0);
  });

  it('waits while the hand shakes', () => {
    const scene = createRunningScene();
    scene.hold((i) => ({ quad: jitter(pageAt(), 0.05, i) }), 60);
    expect(scene.captures()).toEqual([]);
    expect(scene.scanner().hint).toBe('hold-still');
  });

  it('survives a missed detection, but not a long pause', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 2);
    const { progress } = scene.scanner().autoCapture;
    scene.see({});
    expect(scene.scanner().autoCapture.progress).toBe(progress);
    scene.see({ quad: pageAt() }, 2500);
    expect(scene.captures()).toEqual([]);
    expect(scene.scanner().autoCapture.progress).toBe(0);
  });

  it('works with irregular and with slow detections', () => {
    const irregular = createRunningScene();
    [60, 400, 90, 250, 100].forEach((ms) =>
      irregular.see({ quad: pageAt() }, ms),
    );
    expect(irregular.captures()).toHaveLength(1);

    const slow = createRunningScene();
    // As slow as the first phone was while it collected frames.
    slow.see({ quad: pageAt() }, 1400);
    expect(slow.captures()).toEqual([]);
    slow.see({ quad: pageAt() }, 1400);
    expect(slow.captures()).toHaveLength(1);
  });

  it.each([
    [150, 600],
    [300, 900],
  ])(
    'with %i ms per detection, a page that comes to rest waits at most %i ms',
    (interval, limit) => {
      const scene = createRunningScene();
      let still = 0;
      // The phone stops right after a detection, which is the worst moment.
      scene.hold((i) => ({ quad: pageAt(0.5 + i * 0.05) }), 6);
      while (scene.captures().length === 0) {
        scene.see({ quad: jitter(pageAt(), 0.002, still) }, interval);
        still++;
      }
      // The last detection has to end, too.
      expect((still + 1) * interval).toBeLessThanOrEqual(limit);
      expect(scene.captures()).toMatchObject([
        { stillSince: 1000 + 6 * INTERVAL + interval },
      ]);
    },
  );

  it('says to hold longer while a capture needs several frames', () => {
    const scene = createRunningScene();
    scene.send({ type: 'noise-measured', isNoisy: true });
    scene.see({ quad: pageAt() });
    expect(scene.scanner().hint).toBe('hold-still');
    scene.hold({ quad: pageAt() }, 3);
    expect(scene.scanner()).toMatchObject({
      status: 'capturing',
      hint: 'hold-longer',
    });
    scene.takePicture();
    expect(scene.scanner().hint).toBeUndefined();
  });

  it('ignores observations that arrive out of order', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 3);
    const before = scene.scanner();
    scene.see({ quad: pageAt(0.4) }, -300);
    expect(scene.scanner()).toBe(before);
  });

  it('fires nothing while a capture runs and not again for the same page', () => {
    const scene = createRunningScene();
    const view = (i: number): View => ({
      // The phone drifts by a quarter of the picture, but shows the same page.
      quad: jitter(pageAt(0.6, i * 0.004), 0.003, i),
      signature: FIRST_PAGE,
    });
    scene.hold(view, 20);
    expect(scene.captures()).toHaveLength(1);
    scene.send({ type: 'capture-requested' });
    expect(scene.captures()).toHaveLength(1);
    scene.endCapture();
    scene.hold((i) => view(i + 20), 30);
    expect(scene.captures()).toHaveLength(1);
    expect(scene.scanner().autoCapture).toMatchObject({
      progress: 0,
      isWaitingForChange: true,
    });
  });

  it('captures the next page when it is laid on top in the same place', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 6);
    scene.endCapture();
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 10);
    scene.hold({ quad: pageAt(), signature: SECOND_PAGE }, 7);
    expect(scene.captures()).toHaveLength(2);
  });

  it('captures a look-alike page because the swap itself was seen', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 6);
    scene.endCapture();
    // Two sightings of a sheet passing over, then a copy of the same form.
    scene.hold({ quad: pageAt(0.7, 0.05), signature: SECOND_PAGE }, 2);
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 7);
    expect(scene.captures()).toHaveLength(2);
  });

  it('captures again after the page left, but not after a short lapse', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 6);
    scene.endCapture();
    scene.hold({}, 4);
    scene.hold({ quad: pageAt() }, 10);
    expect(scene.captures()).toHaveLength(1);
    scene.hold({}, 8);
    scene.hold({ quad: pageAt() }, 6);
    expect(scene.captures()).toHaveLength(2);
  });

  it('goes by movement when there are no signatures', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(0.6) }, 6);
    scene.endCapture();
    scene.see({ quad: pageAt(0.6, 0.15) });
    scene.hold({ quad: pageAt(0.6) }, 10);
    expect(scene.captures()).toHaveLength(1);
    scene.hold({ quad: pageAt(0.6, 0.15) }, 7);
    expect(scene.captures()).toHaveLength(2);
  });

  it('does not repeat a failed capture until something moves', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(0.6), signature: FIRST_PAGE }, 6);
    scene.endCapture('capture-failed');
    expect(scene.scanner()).toMatchObject({
      status: 'running',
      lastError: 'capture-failed',
    });
    scene.hold({ quad: pageAt(0.6), signature: FIRST_PAGE }, 10);
    expect(scene.captures()).toHaveLength(1);
    scene.hold({ quad: pageAt(0.6, 0.15), signature: FIRST_PAGE }, 7);
    expect(scene.captures()).toHaveLength(2);
    expect(scene.scanner().lastError).toBeUndefined();
  });

  it('can be switched off and on, without firing at once', () => {
    const scene = createRunningScene({}, { isAutoCaptureEnabled: false });
    scene.hold({ quad: pageAt() }, 20);
    expect(scene.captures()).toEqual([]);
    expect(scene.scanner()).toMatchObject({
      hint: 'ready',
      autoCapture: { progress: 0 },
    });
    scene.send({ type: 'auto-capture-set', isEnabled: true });
    scene.see({ quad: pageAt() });
    expect(scene.captures()).toEqual([]);
    scene.hold({ quad: pageAt() }, 5);
    expect(scene.captures()).toHaveLength(1);
  });

  it('does not take a pause for the page being away', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 6);
    scene.endCapture();
    // A minute later the phone still moves for two detections.
    scene.send({ type: 'resumed', time: 1000 + 6 * INTERVAL + 60_000 });
    scene.see({}, 60_000);
    scene.see({});
    scene.hold({ quad: pageAt() }, 10);
    expect(scene.captures()).toHaveLength(1);
  });

  it('does not know after a pause where the page is', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 2);
    scene.send({ type: 'paused' });
    expect(scene.send({ type: 'capture-requested' })).toEqual([
      { type: 'capture', captureId: 1, trigger: 'manual' },
    ]);
  });

  it('captures the same page again when asked to', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 6);
    scene.endCapture();
    scene.send({ type: 'rearmed' });
    scene.hold({ quad: pageAt() }, 6);
    expect(scene.captures()).toHaveLength(2);
  });
});

describe('manual capture', () => {
  it('works at any time, also in the dark and without a page', () => {
    const scene = createRunningScene();
    scene.hold({ brightness: 0.05 }, 5);
    expect(scene.send({ type: 'capture-requested' })).toEqual([
      { type: 'capture', captureId: 1, trigger: 'manual' },
    ]);
    scene.endCapture();
    scene.see({ quad: pageAt(0.3), brightness: 0.05 });
    expect(scene.send({ type: 'capture-requested' })).toMatchObject([
      { captureId: 2, trigger: 'manual', quad: pageAt(0.3) },
    ]);
  });

  it('is not followed by an automatic one of the same page', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt() }, 2);
    scene.send({ type: 'capture-requested' });
    scene.endCapture();
    scene.hold({ quad: pageAt() }, 20);
    expect(scene.captures()).toHaveLength(1);
  });

  it('needs a running camera', () => {
    const scene = createScene();
    expect(scene.send({ type: 'capture-requested' })).toEqual([]);
    expect(scene.scanner().status).toBe('idle');
  });
});

describe('making the page after the picture was taken', () => {
  const outline = { quad: pageAt(), pictureSize: PICTURE };

  /** The first page is taken, and its page is being made. */
  const createTakenScene = (): ReturnType<typeof createScene> => {
    const scene = createRunningScene();
    scene.send({ type: 'outline-changed', outline });
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 6);
    scene.takePicture();
    return scene;
  };

  /** A minute later the page is ready, and the live picture is looked at again. */
  const finish = (scene: ReturnType<typeof createScene>): void => {
    scene.endCapture();
    scene.send({ type: 'resumed', time: 1000 + 6 * INTERVAL + 60_000 });
  };

  it('tells it apart from holding still, without outline and hint', () => {
    const scene = createRunningScene();
    scene.send({ type: 'outline-changed', outline });
    scene.hold({ quad: pageAt() }, 6);
    expect(scene.scanner()).toMatchObject({ status: 'capturing', outline });
    expect(scene.scanner().hint).toBeDefined();
    scene.takePicture();
    expect(scene.scanner()).toMatchObject({
      status: 'processing',
      autoCapture: { progress: 0, isWaitingForChange: true },
    });
    expect(scene.scanner().outline).toBeUndefined();
    expect(scene.scanner().hint).toBeUndefined();
    scene.endCapture();
    expect(scene.scanner().status).toBe('running');
  });

  it('takes nothing in and starts nothing until the page is ready', () => {
    const scene = createTakenScene();
    const before = scene.scanner();
    scene.hold({ quad: pageAt(0.4), signature: SECOND_PAGE }, 10);
    scene.send({ type: 'outline-changed', outline });
    scene.send({ type: 'capture-requested' });
    expect(scene.scanner()).toBe(before);
    expect(scene.captures()).toHaveLength(1);
  });

  it('ignores a picture of an earlier capture, and one that nobody asked for', () => {
    const scene = createRunningScene();
    scene.send({ type: 'picture-taken', captureId: 0 });
    expect(scene.scanner().status).toBe('running');
    scene.send({ type: 'capture-requested' });
    scene.start();
    scene.send({ type: 'capture-requested' });
    scene.send({ type: 'picture-taken', captureId: 1 });
    expect(scene.scanner().status).toBe('capturing');
    scene.send({ type: 'picture-taken', captureId: 2 });
    expect(scene.scanner().status).toBe('processing');
    scene.send({ type: 'capture-ended', captureId: 1 });
    expect(scene.scanner().status).toBe('processing');
  });

  it('does not take the time without observations for the page being away', () => {
    const scene = createTakenScene();
    finish(scene);
    scene.see({}, 60_000);
    scene.see({});
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 10);
    expect(scene.captures()).toHaveLength(1);
    expect(scene.scanner().autoCapture.isWaitingForChange).toBe(true);
  });

  it('captures a page that was swapped meanwhile', () => {
    const scene = createTakenScene();
    finish(scene);
    scene.see({ quad: pageAt(), signature: SECOND_PAGE }, 60_000);
    scene.hold({ quad: pageAt(), signature: SECOND_PAGE }, 7);
    expect(scene.captures()).toHaveLength(2);
  });

  it('goes back to the live picture with the error when the page cannot be made', () => {
    const scene = createTakenScene();
    scene.endCapture('capture-failed');
    expect(scene.scanner()).toMatchObject({
      status: 'running',
      lastError: 'capture-failed',
    });
  });

  it('ends with the camera', () => {
    const scene = createTakenScene();
    scene.send({ type: 'stopped', error: 'camera-ended' });
    scene.endCapture();
    expect(scene.scanner()).toMatchObject({
      status: 'idle',
      lastError: 'camera-ended',
    });
  });
});

describe('camera', () => {
  it('clears what belongs to the live picture when it stops', () => {
    const scene = createRunningScene();
    scene.send({
      type: 'outline-changed',
      outline: { quad: pageAt(), pictureSize: PICTURE },
    });
    scene.hold({ quad: pageAt() }, 3);
    expect(scene.scanner().outline?.quad).toEqual(pageAt());
    scene.send({ type: 'page-added', page: pageInfo('a') });
    scene.send({ type: 'stopped', error: 'camera-ended' });
    expect(scene.scanner()).toMatchObject({
      status: 'idle',
      lastError: 'camera-ended',
      autoCapture: { progress: 0 },
      pages: [{ id: 'a' }],
    });
    expect(scene.scanner().hint).toBeUndefined();
    expect(scene.scanner().outline).toBeUndefined();
  });

  it('stays off when it was stopped before it was ready', () => {
    const scene = createScene();
    scene.send({ type: 'start-requested' });
    scene.send({ type: 'stopped' });
    scene.send({ type: 'started' });
    expect(scene.scanner().status).toBe('idle');
  });

  it('ignores the end of a capture from before a restart', () => {
    const scene = createRunningScene();
    scene.send({ type: 'capture-requested' });
    scene.start();
    scene.send({ type: 'capture-requested' });
    scene.send({ type: 'capture-ended', captureId: 1, error: 'aborted' });
    expect(scene.scanner().status).toBe('capturing');
    expect(scene.scanner().lastError).toBeUndefined();
    scene.send({ type: 'capture-ended', captureId: 2 });
    expect(scene.scanner().status).toBe('running');
  });

  it('gives subscribers the same object when nothing changed', () => {
    const scene = createRunningScene({}, { isAutoCaptureEnabled: false });
    scene.hold({ quad: pageAt() }, 12);
    const before = scene.scanner();
    scene.hold({ quad: pageAt() }, 5);
    expect(scene.scanner()).toBe(before);
  });
});

describe('pages', () => {
  const createFilledScene = () => {
    const scene = createScene();
    ['a', 'b', 'c'].forEach((id) =>
      scene.send({ type: 'page-added', page: pageInfo(id) }),
    );
    const ids = (): string =>
      scene
        .scanner()
        .pages.map((p) => p.id)
        .join('');
    return { ...scene, ids };
  };

  it('replaces the second page in place and releases the old one', () => {
    const scene = createFilledScene();
    scene.send({ type: 'page-replaced', id: 'b', page: pageInfo('d') });
    expect(scene.ids()).toBe('adc');
    expect(scene.released()).toEqual(['b']);
  });

  it('releases a retake whose page was removed meanwhile', () => {
    const scene = createFilledScene();
    scene.send({ type: 'page-removed', id: 'b' });
    scene.send({ type: 'page-replaced', id: 'b', page: pageInfo('d') });
    expect(scene.ids()).toBe('ac');
    expect(scene.released()).toEqual(['b', 'd']);
  });

  it('releases every page exactly once', () => {
    const scene = createFilledScene();
    scene.send({ type: 'page-removed', id: 'a' });
    scene.send({ type: 'page-removed', id: 'a' });
    scene.send({ type: 'pages-cleared' });
    scene.send({ type: 'pages-cleared' });
    expect(scene.released()).toEqual(['a', 'b', 'c']);
    expect(scene.ids()).toBe('');
  });

  it('moves, inserts and updates without releasing anything', () => {
    const scene = createFilledScene();
    scene.send({ type: 'page-moved', id: 'a', toIndex: 2 });
    expect(scene.ids()).toBe('bca');
    scene.send({ type: 'page-moved', id: 'a', toIndex: -5 });
    expect(scene.ids()).toBe('abc');
    scene.send({ type: 'page-added', page: pageInfo('d'), index: 1 });
    expect(scene.ids()).toBe('adbc');
    scene.send({
      type: 'page-updated',
      id: 'b',
      changes: { enhancement: { preset: 'grey' } },
    });
    expect(scene.scanner().pages[2]).toMatchObject({
      id: 'b',
      enhancement: { preset: 'grey' },
    });
    const before = scene.scanner();
    scene.send({ type: 'page-moved', id: 'b', toIndex: 2 });
    scene.send({ type: 'page-updated', id: 'x', changes: {} });
    expect(scene.scanner()).toBe(before);
    expect(scene.released()).toEqual([]);
  });

  it('refuses an id that is taken', () => {
    const scene = createFilledScene();
    expect(() =>
      scene.send({ type: 'page-added', page: pageInfo('a') }),
    ).toThrow('already taken');
  });
});

describe('while the brightness changes', () => {
  it('waits with the automatic capture, and takes the steady page right after', () => {
    const scene = createRunningScene();
    scene.send({ type: 'light-changing', isChanging: true });
    scene.hold({ quad: pageAt(), brightness: undefined }, 10);
    expect(scene.captures()).toEqual([]);
    // Full would mean that the picture is being taken.
    expect(scene.scanner().autoCapture.progress).toBe(0.9);
    scene.send({ type: 'light-changing', isChanging: false });
    scene.see({ quad: pageAt() });
    expect(scene.captures()).toHaveLength(1);
  });

  it('still captures when somebody asks for it', () => {
    const scene = createRunningScene();
    scene.send({ type: 'light-changing', isChanging: true });
    scene.see({ quad: pageAt() });
    scene.send({ type: 'capture-requested' });
    expect(scene.captures()).toHaveLength(1);
  });

  it('keeps a captured page captured, although it looks different', () => {
    const scene = createRunningScene();
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 5);
    scene.takePicture();
    scene.endCapture();
    scene.send({ type: 'light-changing', isChanging: true });
    // What the SDK leaves out of such an observation.
    scene.hold({ quad: pageAt(), signature: undefined }, 5);
    scene.send({ type: 'light-changing', isChanging: false });
    scene.hold({ quad: pageAt(), signature: FIRST_PAGE }, 5);
    expect(scene.captures()).toHaveLength(1);
  });
});

describe('a page nobody has measured yet', () => {
  const createUnmeasuredScene = (
    movementLimit = 1000,
  ): ReturnType<typeof createScene> => {
    const scene = createScene({ autoCapture: { movementLimit } });
    scene.start();
    scene.send({ type: 'movement-measured', isMoving: undefined });
    return scene;
  };

  it('waits until it is known whether it moves, and is not blamed for it', () => {
    const scene = createUnmeasuredScene();
    scene.hold({ quad: pageAt() }, 7);
    expect(scene.captures()).toHaveLength(0);
    expect(scene.scanner().autoCapture.progress).toBeLessThan(1);
    expect(scene.scanner().hint).toBe('ready');
    scene.send({ type: 'movement-measured', isMoving: false });
    scene.see({ quad: pageAt() });
    expect(scene.captures()).toHaveLength(1);
  });

  it('waits on when it turns out to move, but no longer than the limit in all', () => {
    const scene = createUnmeasuredScene();
    scene.hold({ quad: pageAt() }, 6);
    scene.send({ type: 'movement-measured', isMoving: true });
    scene.hold({ quad: pageAt() }, 2);
    expect(scene.captures()).toHaveLength(0);
    scene.hold({ quad: pageAt() }, 3);
    expect(scene.captures()).toHaveLength(1);
  });

  it('is captured after the limit when the answer never comes', () => {
    const scene = createUnmeasuredScene();
    scene.hold({ quad: pageAt() }, 8);
    expect(scene.captures()).toHaveLength(0);
    scene.hold({ quad: pageAt() }, 3);
    expect(scene.captures()).toHaveLength(1);
  });

  it('does not wait for a tap, which says nothing about holding still', () => {
    const scene = createUnmeasuredScene();
    scene.hold({ quad: pageAt() }, 1);
    scene.send({ type: 'capture-requested' });
    expect(scene.captures()).toHaveLength(1);
    expect(scene.scanner().hint).not.toBe('hold-longer');
  });
});

describe('a page that moves in the pictures', () => {
  const createMovingScene = (
    movementLimit = 1000,
  ): ReturnType<typeof createScene> => {
    const scene = createScene({ autoCapture: { movementLimit } });
    scene.start();
    scene.send({ type: 'movement-measured', isMoving: true });
    return scene;
  };
  const countCaptures = ({
    captures,
  }: ReturnType<typeof createScene>): number => captures().length;

  it('is captured as soon as there is a picture in which it does not', () => {
    const scene = createMovingScene();
    scene.hold({ quad: pageAt() }, 5);
    expect(countCaptures(scene)).toBe(0);
    expect(scene.scanner().hint).toBe('hold-still');
    expect(scene.scanner().autoCapture.progress).toBeLessThan(1);
    scene.send({ type: 'movement-measured', isMoving: false });
    scene.see({ quad: pageAt() });
    expect(countCaptures(scene)).toBe(1);
  });

  it('is captured after the limit all the same, also when it trembles', () => {
    const scene = createMovingScene();
    // Two or three sightings until it is steady, then a second.
    scene.hold((i) => ({ quad: jitter(pageAt(), 0.004, i) }), 8);
    expect(countCaptures(scene)).toBe(0);
    scene.hold((i) => ({ quad: jitter(pageAt(), 0.004, i) }), 3);
    expect(countCaptures(scene)).toBe(1);
    // Until the picture is taken, it still helps.
    expect(scene.scanner().hint).toBe('hold-still');
  });

  it('starts to wait anew when the page is framed anew', () => {
    const scene = createMovingScene();
    scene.hold({ quad: pageAt() }, 7);
    scene.hold({ quad: pageAt(0.8, 0.09, 0.2) }, 7);
    expect(countCaptures(scene)).toBe(0);
    scene.hold({ quad: pageAt(0.8, 0.09, 0.2) }, 4);
    expect(countCaptures(scene)).toBe(1);
  });

  it('does not wait when the app does not want it, nor for a tap', () => {
    const scene = createMovingScene(0);
    scene.hold({ quad: pageAt() }, 3);
    expect(countCaptures(scene)).toBe(1);
    const tapped = createMovingScene();
    tapped.hold({ quad: pageAt() }, 1);
    tapped.send({ type: 'capture-requested' });
    expect(countCaptures(tapped)).toBe(1);
  });
});
