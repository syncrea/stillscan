import type { HintCode, PageOutline } from '@syncrea/stillscan';

declare const video: HTMLVideoElement;
declare const draw: (hint?: HintCode, outline?: PageOutline) => void;
declare const save: (image: Blob) => void;

// #region scan
import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const scanner = createScanner({ model: docaligner() });

scanner.subscribe(({ hint, outline }) => draw(hint, outline));

await scanner.start(video);
const page = await scanner.capture();

if (page.success) {
  const image = await scanner.exportPage(page.value.id);
  if (image.success) save(image.value);
}
// #endregion
