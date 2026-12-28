import type { ModelDefinition } from '@syncrea/stillscan';

/** Which model finds the pages: DocAligner, or the one trained in `training/`. */
export type ModelChoice = 'docaligner' | 'own';

export const MODEL_NAMES: Readonly<Record<ModelChoice, string>> = {
  docaligner: 'DocAligner LCNet100',
  own: 'our own model',
};

/** Not in the repository, see the README. */
export const OWN_MODEL_FILE = 'page-detector-256-fp16.onnx';

export const toModelChoice = (value: string | null): ModelChoice =>
  value === 'own' ? 'own' : 'docaligner';

/** The page's address with another choice in it. The default needs no parameter. */
export const addressWith = (address: string, choice: ModelChoice): string => {
  const url = new URL(address);
  if (choice === 'own') {
    url.searchParams.set('model', choice);
  } else {
    url.searchParams.delete('model');
  }
  return url.href;
};

/** The same as `training/browser/model-definition.mjs`, which is not part of any package. */
export const ownModel = (): ModelDefinition => ({
  name: 'stillscan-page-detector',
  version: '0.0.0',
  format: 'onnx',
  url: `/models/${OWN_MODEL_FILE}`,
  byteSize: 2_396_190,
  licence: {
    spdx: 'MIT',
    notice: 'Page detection model trained by the stillscan project.',
  },
  input: {
    name: 'image',
    width: 256,
    height: 256,
    layout: 'nchw',
    channelOrder: 'rgb',
    dataType: 'float32',
    resize: 'stretch',
    scale: 1 / 255,
  },
  output: { type: 'corner-heatmaps', name: 'heatmaps', threshold: 0.3 },
  presence: { name: 'page', threshold: 0.5 },
});

/** Whether the computer has the file of our own model. */
export const hasOwnModel = async (): Promise<boolean> => {
  try {
    const response = await fetch('/api/models');
    const files = (await response.json()) as readonly string[];
    return files.includes(OWN_MODEL_FILE);
  } catch {
    // Then the page says that there is none, which is all a person can act on.
    return false;
  }
};

export const MISSING_MODEL_TEXT = `Our own model is not on the computer, so DocAligner is used. Put ${OWN_MODEL_FILE} into apps/lab/models/ and reload this page.`;

/**
 * Prepares the switch between the models and answers which one to use. The
 * choice stands in the address, so a reload and a bookmark keep it.
 */
export const setUpModelChoice = async (
  select: HTMLSelectElement,
  note: HTMLElement,
): Promise<ModelChoice> => {
  const wanted = toModelChoice(
    new URL(location.href).searchParams.get('model'),
  );
  const isMissing = wanted === 'own' && !(await hasOwnModel());
  const choice = isMissing ? 'docaligner' : wanted;
  note.textContent = isMissing ? MISSING_MODEL_TEXT : '';
  select.value = choice;
  select.addEventListener('change', () => {
    // A new page, because a scanner keeps its model for life.
    location.assign(addressWith(location.href, toModelChoice(select.value)));
  });
  return choice;
};
