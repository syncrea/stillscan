import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { expect, it } from 'vitest';

it('checks the samples against the real SDK as soon as there is one', async () => {
  const sdk = await readFile(
    new URL('../../../../packages/stillscan/src/index.ts', import.meta.url),
    'utf8',
  );
  const hasStandIn = existsSync(
    new URL('../samples/pending-sdk.ts', import.meta.url),
  );
  // The stand-in would silently win over the real types.
  expect(
    sdk.includes('createScanner') && hasStandIn,
    'The SDK exports createScanner now: delete src/samples/pending-sdk.ts and this test, then run the typecheck.',
  ).toBe(false);
});
