import { createFrame, fail, succeed, type Frame } from '@stillscan/core';
import {
  createPageStore,
  type PagePictures,
  type PictureCodec,
} from './page-store';

/** A frame whose memory reports every release, also a second one. */
const createTracked = (): { frame: Frame; close: ReturnType<typeof vi.fn> } => {
  const close = vi.fn();
  return {
    frame: createFrame({
      type: 'bitmap',
      bitmap: { width: 10, height: 10, close } as unknown as ImageBitmap,
    }),
    close,
  };
};

const createPictures = () => {
  const tracked = {
    source: createTracked(),
    straightened: createTracked(),
    image: createTracked(),
  };
  const pictures: PagePictures = {
    source: tracked.source.frame,
    straightened: tracked.straightened.frame,
    image: tracked.image.frame,
  };
  const closeCounts = () =>
    [tracked.source, tracked.straightened, tracked.image].map(
      ({ close }) => close.mock.calls.length,
    );
  return { pictures, closeCounts };
};

const createDeferred = () => {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = () => done();
  });
  return { promise, resolve };
};

/** Files of 25 bytes, a sixteenth of the pixels. */
const createCodec = () => {
  const decoded: ReturnType<typeof createTracked>[] = [];
  const codec: PictureCodec = {
    encode: vi.fn(async () => succeed(new Blob([new Uint8Array(25)]))),
    decode: vi.fn(async () => {
      const tracked = createTracked();
      decoded.push(tracked);
      return succeed(tracked.frame);
    }),
  };
  return { codec, decoded };
};

describe('page store', () => {
  it('closes every picture once when its page is released', () => {
    const store = createPageStore();
    const [a, b] = [createPictures(), createPictures()];
    store.put('a', a.pictures);
    store.put('b', b.pictures);
    expect(store.byteSize()).toBe(2400);
    store.release(['a', 'unknown']);
    store.release(['a']);
    expect(a.closeCounts()).toEqual([1, 1, 1]);
    expect(b.closeCounts()).toEqual([0, 0, 0]);
    expect(store.byteSize()).toBe(1200);
    expect(() => store.put('b', a.pictures)).toThrow('already');
  });

  it('closes only what an update replaces', () => {
    const store = createPageStore();
    const page = createPictures();
    const image = createTracked();
    store.put('a', page.pictures);
    expect(store.update('a', { image: image.frame })).toBe(true);
    expect(page.closeCounts()).toEqual([0, 0, 1]);
    store.release(['a']);
    expect(page.closeCounts()).toEqual([1, 1, 1]);
    expect(image.close).toHaveBeenCalledTimes(1);
  });

  it('closes an update that comes after its page was removed', () => {
    const store = createPageStore();
    const late = createTracked();
    expect(store.update('gone', { image: late.frame })).toBe(false);
    expect(late.close).toHaveBeenCalledTimes(1);
  });

  it('keeps a picture open for its user when the page is removed', async () => {
    const store = createPageStore();
    const page = createPictures();
    const { promise, resolve } = createDeferred();
    store.put('a', page.pictures);
    const using = store.use('a', 'source', async (frame) => {
      await promise;
      return succeed(frame.isClosed);
    });
    store.release(['a']);
    expect(page.closeCounts()).toEqual([0, 1, 1]);
    resolve();
    expect(await using).toEqual(succeed(false));
    expect(page.closeCounts()).toEqual([1, 1, 1]);
    expect(
      await store.use('a', 'source', async () => succeed(1)),
    ).toMatchObject({ error: { code: 'unknown-page' } });
  });

  it('turns all but the last used page into files and decodes on demand', async () => {
    const { codec, decoded } = createCodec();
    const store = createPageStore({ codec });
    const pages = ['a', 'b', 'c'].map((id) => {
      const page = createPictures();
      store.put(id, page.pictures);
      return page;
    });
    await store.use('a', 'image', async () => succeed(undefined));
    // Two at once must not encode twice.
    await Promise.all([store.compact(), store.compact()]);
    expect(codec.encode).toHaveBeenCalledTimes(6);
    expect(pages.map((page) => page.closeCounts())).toEqual([
      [0, 0, 0],
      [1, 1, 1],
      [1, 1, 1],
    ]);
    expect(store.byteSize()).toBe(1200 + 6 * 25);

    const width = await store.use('b', 'source', async (frame) =>
      succeed(frame.width),
    );
    expect(width).toEqual(succeed(10));
    expect(decoded).toHaveLength(1);
    expect(decoded[0].close).toHaveBeenCalledTimes(1);
    store.release(['a', 'b', 'c']);
    expect(pages.flatMap((page) => page.closeCounts())).toEqual(
      Array(9).fill(1),
    );
  });

  it('keeps the pixels when encoding fails', async () => {
    const { codec } = createCodec();
    const store = createPageStore({
      codec: { ...codec, encode: async () => fail('out-of-memory') },
      maxRawPages: 0,
    });
    const page = createPictures();
    store.put('a', page.pictures);
    expect(await store.compact()).toEqual(fail('out-of-memory'));
    expect(page.closeCounts()).toEqual([0, 0, 0]);
  });

  it('survives a page that is removed while it is encoded', async () => {
    const { promise, resolve } = createDeferred();
    const { codec } = createCodec();
    const store = createPageStore({
      codec: {
        ...codec,
        encode: async () => {
          await promise;
          return succeed(new Blob(['x']));
        },
      },
      maxRawPages: 0,
    });
    const page = createPictures();
    store.put('a', page.pictures);
    const compacting = store.compact();
    await Promise.resolve();
    await Promise.resolve();
    store.release(['a']);
    resolve();
    expect(await compacting).toEqual(succeed(undefined));
    expect(page.closeCounts()).toEqual([1, 1, 1]);
    expect(store.byteSize()).toBe(0);
  });
});
