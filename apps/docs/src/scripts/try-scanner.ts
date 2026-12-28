/** Everything large behind the try-it page. It is only loaded after a click. */
import '@syncrea/stillscan-ui';
import { createScanner, type Scanner } from '@syncrea/stillscan';
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import {
  DEFAULT_LABELS,
  type ScannedPage,
} from '@syncrea/stillscan-ui/elements';

export const makeScanner = (): Scanner =>
  createScanner({ model: docaligner() });

export type PhotoResult =
  | {
      readonly success: true;
      readonly page: ScannedPage;
      /** Set when there is something to say about the page. */
      readonly remark?: string;
    }
  | { readonly success: false; readonly message: string };

/** Makes a page of a photo with the SDK alone, without the element. */
export const scanPhoto = async (
  scanner: Scanner,
  photo: Blob,
): Promise<PhotoResult> => {
  const { errors, review } = DEFAULT_LABELS;
  const imported = await scanner.importImage(photo);
  if (!imported.success) {
    return { success: false, message: errors[imported.error.code].text };
  }
  const info = imported.value;
  // A photo becomes a page even when the model does not load.
  const { lastError } = scanner.snapshot;
  const remark = lastError
    ? errors[lastError].text
    : info.isDetected
      ? undefined
      : review.notDetected;
  const written = await scanner.exportPage(info.id);
  scanner.removePage(info.id);
  return written.success
    ? {
        success: true,
        page: { image: written.value, info },
        ...(remark !== undefined && { remark }),
      }
    : { success: false, message: errors[written.error.code].text };
};
