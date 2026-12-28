import type { ErrorCode, HintCode, PageOutline } from '@syncrea/stillscan';

declare const video: HTMLVideoElement;
declare const svg: SVGSVGElement;
declare const polygon: SVGPolygonElement;
declare const showHint: (hint: HintCode | undefined) => void;
declare const showMessage: (text: string) => void;
declare const showError: (code: ErrorCode) => void;
declare const save: (image: Blob) => void;

// #region create
import { createScanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';

const scanner = createScanner({ model: docaligner() });
// #endregion

// #region start
const started = await scanner.start(video);

if (!started.success) {
  showError(started.error.code);
}
// #endregion

// #region subscribe
scanner.subscribe(({ hint, outline }) => {
  showHint(hint);
  drawOutline(outline);
});
// #endregion

// #region outline
function drawOutline(outline: PageOutline | undefined): void {
  if (!outline) {
    polygon.setAttribute('points', '');
    return;
  }
  const { quad, pictureSize } = outline;
  const { topLeft, topRight, bottomRight, bottomLeft } = quad;
  const corners = [topLeft, topRight, bottomRight, bottomLeft];
  svg.setAttribute('viewBox', `0 0 ${pictureSize.width} ${pictureSize.height}`);
  polygon.setAttribute(
    'points',
    corners.map(({ x, y }) => `${x},${y}`).join(' '),
  );
}
// #endregion

// #region capture
const captured = await scanner.capture();

if (captured.success) {
  const file = await scanner.exportPage(captured.value.id, { format: 'jpeg' });
  if (file.success) {
    save(file.value);
  }
}
// #endregion

// #region status
scanner.subscribe(({ status }) => {
  if (status === 'capturing') {
    showMessage('Keep holding still');
  } else if (status === 'processing') {
    showMessage('Picture taken. Preparing the page');
  }
});
// #endregion

// #region dispose
scanner.stop(); // releases the camera, keeps the pages
scanner.dispose(); // releases everything
// #endregion
