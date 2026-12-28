import {
  createFrame,
  fail,
  succeed,
  type Frame,
  type FrameOrigin,
  type Result,
  type Size,
} from '@stillscan/core';
import type { PictureCodec } from '@stillscan/session';
import type { WorkerLink } from './worker-link';

/** Pixels of an imported picture that are worked with, about as many as a page image can have. */
const MAX_WORKING_PIXELS = 4096 * 4096;

/** Larger pictures are not even decoded: 120 megapixels take half a gigabyte. */
const MAX_DECODED_PIXELS = 120_000_000;

/**
 * JPEG quality of pictures that are worked with again. On a simulated picture
 * in good light the loss is half of one frame's noise, for half a byte per
 * pixel; at 0.95 it is three quarters, which would undo a part of what
 * stacking won (`picture-file.browser.test.ts`).
 */
const STORED_QUALITY = 0.98;

const describe = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error);

/**
 * The size of a picture file as it is shown, without decoding its pixels.
 * Nothing when that cannot be found out, for example because a content
 * security policy forbids `blob:` pictures.
 */
const measure = async (file: Blob): Promise<Size | undefined> => {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    return image.naturalWidth > 0
      ? { width: image.naturalWidth, height: image.naturalHeight }
      : undefined;
  } catch {
    // Decoding tells whether the file or only this way of measuring is the problem.
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
};

/** Opens a photo, turned the way its EXIF data says, and makes huge ones smaller. The frame belongs to the caller. */
export const openPicture = async (
  file: Blob,
): Promise<Result<Frame, 'image-unreadable' | 'image-too-large'>> => {
  const size = await measure(file);
  const pixels = size ? size.width * size.height : 0;
  if (pixels > MAX_DECODED_PIXELS) {
    return fail('image-too-large', `${size?.width} x ${size?.height}`);
  }
  const scale = Math.min(
    1,
    Math.sqrt(MAX_WORKING_PIXELS / Math.max(pixels, 1)),
  );
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      ...(size &&
        scale < 1 && {
          resizeWidth: Math.floor(size.width * scale),
          resizeHeight: Math.floor(size.height * scale),
          resizeQuality: 'high',
        }),
    });
    return succeed(createFrame({ type: 'bitmap', bitmap }));
  } catch (error) {
    return fail('image-unreadable', describe(error));
  }
};

/** Packs the pictures of pages that nobody works on. Encoding runs in the worker, decoding in the browser's own threads. */
export const createPictureCodec = (
  link: Pick<WorkerLink, 'call'>,
): PictureCodec => {
  // A file cannot say which part of the camera's picture it shows.
  const origins = new WeakMap<Blob, FrameOrigin>();
  return {
    encode: async (frame) => {
      const written = await link.call(
        'write',
        { frame, options: { format: 'jpeg', quality: STORED_QUALITY } },
        { keepFrames: true },
      );
      if (written.success && frame.origin) {
        origins.set(written.value, frame.origin);
      }
      return written;
    },
    decode: async (file) => {
      try {
        const bitmap = await createImageBitmap(file);
        const origin = origins.get(file);
        return succeed(
          createFrame(
            { type: 'bitmap', bitmap },
            { ...(origin && { origin }) },
          ),
        );
      } catch (error) {
        return fail('out-of-memory', describe(error));
      }
    },
  };
};
