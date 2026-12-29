/**
 * Whether any worker of this page has lost its GPU. It outlives the scanner,
 * because the next one runs on the same phone.
 */
let hasLost = false;

export const wasGraphicsLost = (): boolean => hasLost;

export const rememberGraphicsLoss = (): void => {
  hasLost = true;
};

/** Apple's engine, on an iPhone in every browser. It tells nobody how much memory there is. */
export const isAppleEngine = (): boolean =>
  navigator.vendor.startsWith('Apple');

/** Only for tests, which play several phones on one page. */
export const forgetGraphicsLoss = (): void => {
  hasLost = false;
};
