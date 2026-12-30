/**
 * Where a problem starts and where it ends. The gap between the two keeps a
 * value near the limit from switching back and forth. If `enter` is the lower
 * number, small values are the problem; otherwise large ones are.
 */
export interface Threshold {
  /** From this value on it is a problem. */
  readonly enter: number;
  /** From this value on it no longer is. */
  readonly leave: number;
}

/** When a page counts as gone. Times in milliseconds. */
export interface PresenceSettings {
  /**
   * Detections in a row that have to miss the page, so that one failure never counts.
   * @defaultValue `2`
   */
  readonly minMisses: number;
  /**
   * The page is lost after this long without a sighting: `no-page`, and steadiness starts over.
   * @defaultValue `400`
   */
  readonly lostAfter: number;
  /**
   * The page has left after this long: the next one may be captured automatically.
   * @defaultValue `1000`
   */
  readonly leftAfter: number;
}

/** When which hint shows. Times in milliseconds. */
export interface HintSettings {
  /**
   * `too-dark`: mean brightness of the page, 0 to 1, sRGB-encoded.
   * @defaultValue `{ enter: 0.25, leave: 0.3 }`
   */
  readonly brightness: Threshold;
  /**
   * `too-dark`: a dark page whose picture has no more noise than this is
   * clear enough all the same, unless it is darker than half the limit. In
   * the unit of `CaptureSettings.noiseTarget`.
   * @defaultValue `0.012`
   */
  readonly clearNoise: number;
  /**
   * `too-far`: the page's share of the picture's area.
   * @defaultValue `{ enter: 0.2, leave: 0.23 }`
   */
  readonly pageArea: Threshold;
  /**
   * `too-tilted`: angle between the camera's axis and straight above, in degrees.
   * @defaultValue `{ enter: 30, leave: 25 }`
   */
  readonly tilt: Threshold;
  /**
   * `page-cut-off`: distance of the closest corner to the picture's edge, as a share of the short side.
   * @defaultValue `{ enter: 0.01, leave: 0.02 }`
   */
  readonly edgeDistance: Threshold;
  /**
   * Another hint has to be true for this long before it shows.
   * @defaultValue `300`
   */
  readonly settleTime: number;
  /**
   * A hint stays at least this long.
   * @defaultValue `800`
   */
  readonly minDuration: number;
}

/** When a capture starts by itself. Times in milliseconds. */
export interface AutoCaptureSettings {
  /**
   * How far a corner may move within `steadyTime`, as a share of the page's size (the square root of its area).
   * @defaultValue `0.02`
   */
  readonly tolerance: number;
  /**
   * How long the page has to be steady.
   * @defaultValue `300`
   */
  readonly steadyTime: number;
  /**
   * Detections the steady time has to contain.
   * @defaultValue `2`
   */
  readonly minDetections: number;
  /**
   * After a longer pause between two detections, steadiness starts over: nobody saw what happened in between.
   * It has to be well above the time one detection takes, or a slow phone never captures by itself.
   * @defaultValue `2000`
   */
  readonly maxGap: number;
  /**
   * How long a page within the tolerance may wait for a picture in which it
   * does not move, because movement smears the print. Then the sharpest one is
   * taken all the same, so that a trembling hand gets a picture too.
   * @defaultValue `1000`
   */
  readonly movementLimit: number;
  /**
   * How different the page in view has to look from the captured one to count
   * as another page. 0 is the same, about 1 is unrelated.
   * @defaultValue `0.3`
   */
  readonly signatureChange: number;
  /**
   * When the looks cannot be compared: from this corner movement on, a
   * captured page counts as changed. A share of the page's size.
   * @defaultValue `0.2`
   */
  readonly cornerChange: number;
}

export interface SessionSettings {
  readonly presence: PresenceSettings;
  readonly hints: HintSettings;
  readonly autoCapture: AutoCaptureSettings;
}

/** Changes to the defaults, per group. */
export interface SessionSettingsOverrides {
  /** When a page counts as gone. */
  readonly presence?: Partial<PresenceSettings>;
  /** When which hint shows. */
  readonly hints?: Partial<HintSettings>;
  /** When a capture starts by itself. */
  readonly autoCapture?: Partial<AutoCaptureSettings>;
}

/**
 * The defaults. They come from geometry, from the detection rate of the
 * measured phone (about 6 per second) and from simulated pictures. None of
 * them has been tried with people yet.
 */
export const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  presence: {
    minMisses: 2,
    // Two to three detections on the measured phone.
    lostAfter: 400,
    // Longer than a detector's lapse, shorter than changing a page by hand.
    leftAfter: 1000,
  },
  hints: {
    // The simulator's page reaches 0.88 in good light, 0.30 with a tenth and
    // 0.20 with a twentieth of it. Here noise starts to eat thin strokes.
    brightness: { enter: 0.25, leave: 0.3 },
    // As much as a picture may have without merging. An iPhone 17 Pro showed
    // pages at 0.26 with a noise of 0.006 to 0.009, and they were easy to read.
    clearNoise: 0.012,
    // In an upright 4K picture an A4 page at 0.2 has about 130 dpi, the least
    // for small print. A page lying sideways cannot fill more than 0.4, so a
    // higher limit would nag about it.
    pageArea: { enter: 0.2, leave: 0.23 },
    // Up to here an unknown lens distorts the proportions less than the 4 %
    // within which they snap to A4 or Letter. The far edge also loses focus.
    tilt: { enter: 30, leave: 25 },
    // About one cell of a corner heatmap with 128 cells per side: closer than
    // that, a corner cannot be told from one outside the picture.
    edgeDistance: { enter: 0.01, leave: 0.02 },
    // Two detections have to agree.
    settleTime: 300,
    // Enough to read two or three words.
    minDuration: 800,
  },
  autoCapture: {
    // 5 mm on A4. All this time people hold still, so it is as short as it can
    // be. Simulated hands that come to rest, with tremor and corners 0.4 % off,
    // waited 0.46 s for the shutter with 150 ms per detection, 0.65 s with 300
    // and 0.87 s with 380 (median; before, with 800 ms and three detections,
    // 0.93, 1.25 and 1.52 s). A phone that passes by at 2 cm per second set it
    // off in 3 % of the cases, at 1 cm per second nearly always. Whether
    // that smears the print is measured in the pictures, see `movementLimit`.
    tolerance: 0.02,
    steadyTime: 300,
    minDetections: 2,
    // On the first phone a detection took 0.8 to 1.4 s while frames were being
    // collected. With 1000 here, steadiness started over again and again, and
    // people held still for ten seconds and more.
    maxGap: 2000,
    // With the 0.5 s of `CaptureSettings.timeLimit` after the shutter that is
    // 1.5 s, as long as a capture in dim light may take.
    movementLimit: 1000,
    // Simulated pictures of the same page reach 0.26, see `PageSignature`.
    signatureChange: 0.3,
    // 5 cm on A4: more than a hand drifts, less than moving to the next page.
    cornerChange: 0.2,
  },
};

/** The defaults with an app's changes. */
export const createSessionSettings = ({
  presence,
  hints,
  autoCapture,
}: SessionSettingsOverrides = {}): SessionSettings => ({
  presence: { ...DEFAULT_SESSION_SETTINGS.presence, ...presence },
  hints: { ...DEFAULT_SESSION_SETTINGS.hints, ...hints },
  autoCapture: { ...DEFAULT_SESSION_SETTINGS.autoCapture, ...autoCapture },
});
