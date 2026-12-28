/** A camera's exposure as numbers: what a phone does with settings, without any picture. */

/** What a pretended camera does with the settings it is given. */
export type ExposureBehaviour = 'follows' | 'ignores' | 'refuses';

export interface ExposureModelOptions {
  /** By which changes happen, in milliseconds. */
  readonly now: () => number;
  readonly behaviour?: ExposureBehaviour;
  /** Time in milliseconds multiplied by ISO that automatic mode needs for this light. The measured phone: 9100. */
  readonly product?: number;
  /** Milliseconds until new settings show, one after the other. The measured phone: 290 to 490. */
  readonly delays?: readonly number[];
}

export interface ExposureModel {
  readonly set: (exposure: {
    readonly time: number;
    readonly iso: number;
  }) => Promise<void>;
  readonly setAutomatic: () => Promise<void>;
  /** Another light: the product that automatic mode needs for it. */
  readonly setProduct: (product: number) => void;
  /**
   * Mean brightness, 0 to 1, sRGB-encoded.
   *
   * @param surface - Light the surface gives back, as a share of what automatic mode aims at.
   */
  readonly brightness: (surface?: number) => number;
  /** What the camera really does now. */
  readonly state: () => {
    readonly isAutomatic: boolean;
    readonly time: number;
    readonly iso: number;
  };
  /** Requests so far, automatic ones as `undefined`. */
  readonly requests: readonly (
    { readonly time: number; readonly iso: number } | undefined
  )[];
}

/** Light that the measured phone gave a page in automatic mode; 0.67 when stored. */
const AUTOMATIC_LIGHT = 0.406;
/** From here on, more ISO gives less than it says. */
const FULL_ISO = 1800;

/** Four times the ISO gave 60 % of the light it should at ISO 3650. */
const effectOf = (iso: number): number =>
  iso <= FULL_ISO ? iso : FULL_ISO * (iso / FULL_ISO) ** 0.28;

/**
 * From here on the phone squeezes the highlights: 1.6 times the light of
 * automatic mode still counted in full, 2.4 times came out as 0.95 and 3.4
 * times as 0.97 when stored. Fitted to the pages of the fifth visit in docs/device-lab.md.
 */
const SHOULDER = 0.65;
const ABOVE_SHOULDER = 0.3;

const squeeze = (light: number): number =>
  light <= SHOULDER
    ? light
    : SHOULDER +
      ABOVE_SHOULDER * (1 - Math.exp((SHOULDER - light) / ABOVE_SHOULDER));

const encode = (light: number): number =>
  light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055;

export const createExposureModel = ({
  now,
  behaviour = 'follows',
  product: firstProduct = 9100,
  delays = [330, 480, 290, 440],
}: ExposureModelOptions): ExposureModel => {
  let product = firstProduct;
  let current: { readonly time: number; readonly iso: number } | undefined;
  let pending: readonly { readonly at: number; readonly to: typeof current }[] =
    [];
  const requests: (typeof current)[] = [];

  const settle = (): void => {
    pending
      .filter(({ at }) => at <= now())
      .forEach(({ to }) => {
        current = to;
      });
    pending = pending.filter(({ at }) => at > now());
  };
  const request = async (to: typeof current, delay: number): Promise<void> => {
    requests.push(to);
    if (to && behaviour === 'refuses') {
      throw new Error('refused');
    }
    if (behaviour === 'follows') {
      settle();
      pending = [...pending, { at: now() + delay, to }];
    }
  };

  return {
    requests,
    set: (exposure) =>
      request(exposure, delays[requests.length % delays.length]),
    setAutomatic: () => request(undefined, 300),
    setProduct: (next) => {
      product = next;
    },
    brightness: (surface = 1) => {
      settle();
      const share = current
        ? // The tone curve bends it: a quarter of the time gave 20 % of the light.
          ((current.time * effectOf(current.iso)) / product) ** 1.14
        : 1;
      return encode(squeeze(AUTOMATIC_LIGHT * surface * share));
    },
    state: () => {
      settle();
      return current
        ? { isAutomatic: false, ...current }
        : { isAutomatic: true, time: 33, iso: product / 33 };
    },
  };
};
