import {
  fail,
  frameByteSize,
  succeed,
  type ErrorCode,
  type Frame,
  type Result,
} from '@stillscan/core';

/**
 * The pictures behind a page: the `source` for correcting corners, the
 * `straightened` page for changing the look, and the enhanced `image`.
 */
export type PictureSlot = 'source' | 'straightened' | 'image';

export type PagePictures = Readonly<Record<PictureSlot, Frame>>;

/**
 * Turns pictures into files and back, so that pages nobody works on take
 * little memory. The SDK provides it, because encoding needs the browser.
 * Both functions follow the rules for stages: `encode` borrows the frame,
 * `decode` returns one that belongs to the caller.
 */
export interface PictureCodec {
  /** The slot allows a different format or quality for what is worked on again. */
  readonly encode: (frame: Frame, slot: PictureSlot) => Promise<Result<Blob>>;
  readonly decode: (file: Blob) => Promise<Result<Frame>>;
}

export interface PageStoreOptions {
  /** Without it, every picture stays in memory as pixels. */
  readonly codec?: PictureCodec;
  /** How many of the pages used last keep their pixels when the store is compacted. */
  readonly maxRawPages?: number | (() => number);
}

/**
 * Owns the pictures of all pages. Every frame handed in is closed exactly
 * once: when its page is released, when another one takes its place, or when
 * a file has taken over. A frame in use is closed as soon as its last user is
 * done.
 *
 * **Memory.** A 4K frame (2160 x 3840) takes 33 MB, or 66 MB as half floats
 * from a stack. An A4 page filling its width takes another 26 MB each for the
 * straightened page and the image. Ten such pages as pixels take 860 MB, more
 * than a phone's browser can be trusted with. With a codec, only the page
 * used last stays as pixels (86 MB) and the other nine become files. At half
 * a byte per pixel, an estimate for JPEG at high quality, those are about 11
 * MB each: 180 MB in total. Decoding adds one picture while it is in use.
 */
export interface PageStore {
  /** Takes over the pictures of a new page. Throws when the id is taken. */
  readonly put: (id: string, pictures: PagePictures) => void;
  /**
   * Takes over new versions of some pictures and closes the old ones. If the
   * page was removed in the meantime, the new ones are closed and the result
   * is `false`.
   */
  readonly update: (id: string, pictures: Partial<PagePictures>) => boolean;
  /**
   * Lends a picture for the time of `work`, decoded if necessary. `work` must
   * not close or keep it. It stays valid even if the page is removed.
   */
  readonly use: <TValue, TCode extends ErrorCode>(
    id: string,
    slot: PictureSlot,
    work: (frame: Frame) => Promise<Result<TValue, TCode>>,
  ) => Promise<Result<TValue>>;
  /** Closes everything these pages hold. Unknown ids are ignored. */
  readonly release: (ids: readonly string[]) => void;
  /**
   * Turns the pixels of all but the pages used last into files, one picture
   * at a time. Call it after a capture. A picture that cannot be encoded
   * stays as it is, and the first failure is returned.
   */
  readonly compact: () => Promise<Result<void>>;
  /** Memory in use, in bytes, including the files. */
  readonly byteSize: () => number;
}

/** A picture as pixels, as a file, or as both while the pixels are still in use. */
interface StoredPicture {
  frame?: Frame;
  file?: Blob;
  users: number;
  /** Set when the pixels are to go as soon as nobody uses them. */
  isFrameObsolete: boolean;
}

const closeWhenUnused = (picture: StoredPicture): void => {
  if (picture.isFrameObsolete && picture.users === 0) {
    picture.frame?.close();
    picture.frame = undefined;
  }
};

const discard = (picture: StoredPicture): void => {
  picture.isFrameObsolete = true;
  closeWhenUnused(picture);
};

const storePicture = (frame: Frame): StoredPicture => ({
  frame,
  users: 0,
  isFrameObsolete: false,
});

const borrow = async <TValue>(
  picture: StoredPicture,
  frame: Frame,
  work: (frame: Frame) => Promise<TValue>,
): Promise<TValue> => {
  picture.users++;
  try {
    return await work(frame);
  } finally {
    picture.users--;
    closeWhenUnused(picture);
  }
};

export const createPageStore = ({
  codec,
  maxRawPages = 1,
}: PageStoreOptions = {}): PageStore => {
  /** The page used last comes last. */
  const pages = new Map<string, Map<PictureSlot, StoredPicture>>();
  let compacting: Promise<Result<void>> | undefined;

  const touch = (id: string): Map<PictureSlot, StoredPicture> | undefined => {
    const pictures = pages.get(id);
    if (pictures) {
      pages.delete(id);
      pages.set(id, pictures);
    }
    return pictures;
  };

  const compactNow = async (
    { encode }: PictureCodec,
    ids: readonly string[],
  ): Promise<Result<void>> => {
    let result: Result<void> = succeed(undefined);
    for (const id of ids) {
      for (const [slot, picture] of pages.get(id) ?? []) {
        if (!picture.frame || picture.isFrameObsolete) {
          continue;
        }
        const encoded = await borrow(picture, picture.frame, (frame) =>
          encode(frame, slot),
        );
        if (encoded.success) {
          picture.file = encoded.value;
          discard(picture);
        } else if (result.success) {
          result = encoded;
        }
      }
    }
    return result;
  };

  return {
    put: (id, pictures) => {
      if (pages.has(id)) {
        throw new Error(`stillscan: page "${id}" already has pictures`);
      }
      pages.set(
        id,
        new Map([
          ['source', storePicture(pictures.source)],
          ['straightened', storePicture(pictures.straightened)],
          ['image', storePicture(pictures.image)],
        ]),
      );
    },
    update: (id, pictures) => {
      const stored = touch(id);
      for (const slot of ['source', 'straightened', 'image'] as const) {
        const frame = pictures[slot];
        if (!frame) {
          continue;
        }
        if (!stored) {
          frame.close();
          continue;
        }
        const old = stored.get(slot);
        stored.set(slot, storePicture(frame));
        if (old) {
          discard(old);
        }
      }
      return stored !== undefined;
    },
    use: async (id, slot, work) => {
      const picture = touch(id)?.get(slot);
      if (!picture) {
        return fail('unknown-page');
      }
      if (picture.frame) {
        return borrow(picture, picture.frame, work);
      }
      if (!codec || !picture.file) {
        throw new Error(
          'stillscan: a stored picture has neither pixels nor file',
        );
      }
      const decoded = await codec.decode(picture.file);
      if (!decoded.success) {
        return decoded;
      }
      try {
        return await work(decoded.value);
      } finally {
        decoded.value.close();
      }
    },
    release: (ids) => {
      ids.forEach((id) => {
        pages.get(id)?.forEach(discard);
        pages.delete(id);
      });
    },
    compact: async () => {
      if (!codec) {
        return succeed(undefined);
      }
      // One after the other: two runs at once would encode the same pictures.
      const previous = compacting;
      const run = (async () => {
        await Promise.allSettled([previous]);
        const ids = [...pages.keys()];
        return compactNow(
          codec,
          ids.slice(
            0,
            Math.max(
              0,
              ids.length -
                (typeof maxRawPages === 'function'
                  ? maxRawPages()
                  : maxRawPages),
            ),
          ),
        );
      })();
      compacting = run;
      return run;
    },
    byteSize: () =>
      [...pages.values()]
        .flatMap((pictures) => [...pictures.values()])
        .reduce(
          (sum, { frame, file }) =>
            sum + (frame ? frameByteSize(frame) : 0) + (file?.size ?? 0),
          0,
        ),
  };
};
