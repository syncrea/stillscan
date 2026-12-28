/** The longest exposure the scanner may use, or `off` for the camera's own automatic. */
export type ExposureChoice = 'off' | '10' | '5';

export const EXPOSURE_NAMES: Readonly<Record<ExposureChoice, string>> = {
  off: 'off',
  '10': '10 ms',
  '5': '5 ms',
};

const DEFAULT_CHOICE: ExposureChoice = 'off';

export const toExposureChoice = (value: string | null): ExposureChoice =>
  value === '10' || value === '5' ? value : DEFAULT_CHOICE;

/** For the scanner's `camera` options. */
export const exposureOptions = (
  choice: ExposureChoice,
): { readonly maxExposureTime?: number } =>
  choice === 'off' ? {} : { maxExposureTime: Number(choice) };

/** The page's address with another choice in it. The default needs no parameter. */
export const addressWithExposure = (
  address: string,
  choice: ExposureChoice,
): string => {
  const url = new URL(address);
  if (choice === DEFAULT_CHOICE) {
    url.searchParams.delete('exposure');
  } else {
    url.searchParams.set('exposure', choice);
  }
  return url.href;
};

/** Prepares the switch and answers which limit to use. Like the model, it stands in the address. */
export const setUpExposureChoice = (
  select: HTMLSelectElement,
): ExposureChoice => {
  const choice = toExposureChoice(
    new URL(location.href).searchParams.get('exposure'),
  );
  select.value = choice;
  select.addEventListener('change', () => {
    // A new page, because a scanner keeps its options for life.
    location.assign(
      addressWithExposure(location.href, toExposureChoice(select.value)),
    );
  });
  return choice;
};
