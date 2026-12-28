import type { Result, ScannerError } from '@syncrea/stillscan';

interface Entry {
  readonly version: unknown;
  readonly url?: string;
}

/**
 * Object URLs of pictures the scanner exports. Loads a picture again when its
 * version changes, shows the old one until then, and frees what is not needed.
 */
export class ImageLoader {
  readonly #entries = new Map<string, Entry>();
  readonly #onChange: () => void;
  readonly #onError: (error: ScannerError) => void;

  constructor(onChange: () => void, onError: (error: ScannerError) => void) {
    this.#onChange = onChange;
    this.#onError = onError;
  }

  /** The picture's URL, or `undefined` until it is there. */
  get(
    id: string,
    version: unknown,
    load: () => Promise<Result<Blob>>,
  ): string | undefined {
    const entry = this.#entries.get(id);
    if (entry?.version !== version) {
      this.#entries.set(id, { version, url: entry?.url });
      void this.#load(id, version, load);
    }
    return entry?.url;
  }

  /** Frees all pictures except these. */
  keepOnly(ids: readonly string[]): void {
    for (const [id, { url }] of this.#entries) {
      if (!ids.includes(id)) {
        if (url) {
          URL.revokeObjectURL(url);
        }
        this.#entries.delete(id);
      }
    }
  }

  async #load(
    id: string,
    version: unknown,
    load: () => Promise<Result<Blob>>,
  ): Promise<void> {
    const result = await load();
    const entry = this.#entries.get(id);
    if (!entry || entry.version !== version) {
      return;
    }
    if (!result.success) {
      this.#onError(result.error);
      return;
    }
    if (entry.url) {
      URL.revokeObjectURL(entry.url);
    }
    this.#entries.set(id, { version, url: URL.createObjectURL(result.value) });
    this.#onChange();
  }
}
