import type { ModelDefinition } from '@syncrea/stillscan';
import { pageDetector } from '@syncrea/stillscan-model';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

/** Which model finds the pages: the project's own, or DocAligner. */
export type ModelChoice = 'own' | 'docaligner';

export const MODEL_NAMES: Readonly<Record<ModelChoice, string>> = {
  own: 'our own model',
  docaligner: 'DocAligner LCNet100',
};

export const toModelChoice = (value: string | null): ModelChoice =>
  value === 'docaligner' ? 'docaligner' : 'own';

/** The page's address with another choice in it. The default needs no parameter. */
export const addressWith = (address: string, choice: ModelChoice): string => {
  const url = new URL(address);
  if (choice === 'own') {
    url.searchParams.delete('model');
  } else {
    url.searchParams.set('model', choice);
  }
  return url.href;
};

export const modelFor = (choice: ModelChoice): ModelDefinition =>
  choice === 'own' ? pageDetector() : docaligner();

/**
 * Prepares the switch between the models and answers which one to use. The
 * choice stands in the address, so a reload and a bookmark keep it.
 */
export const setUpModelChoice = (select: HTMLSelectElement): ModelChoice => {
  const choice = toModelChoice(
    new URL(location.href).searchParams.get('model'),
  );
  select.value = choice;
  select.addEventListener('change', () => {
    // A new page, because a scanner keeps its model for life.
    location.assign(addressWith(location.href, toModelChoice(select.value)));
  });
  return choice;
};
