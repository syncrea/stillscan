import type {
  Scanner,
  ScannerError,
  ScannerSnapshot,
} from '@syncrea/stillscan';
import {
  html,
  LitElement,
  type PropertyDeclarations,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import type { StillscanEventMap } from './events';
import {
  resolveLabels,
  type LabelOverrides,
  type ResolvedLabels,
} from './labels';

type DetailOf<TName extends keyof StillscanEventMap> =
  StillscanEventMap[TName]['detail'];

/** Up to this height a sideways phone gets its controls beside the picture. */
const MAX_WIDE_HEIGHT = 520;

/** Calls under way per scanner, whichever component made them. */
const pendingCalls = new WeakMap<Scanner, number>();

/** What all components share: the scanner, the texts, the look and the live region. */
export abstract class StillscanElement extends LitElement {
  static override properties: PropertyDeclarations = {
    scanner: { attribute: false },
    labels: { attribute: false },
    theme: { reflect: true },
  };

  /** The SDK's scanner. The app creates it and disposes of it. */
  declare scanner?: Scanner;
  /** Own texts, whole or in part. */
  declare labels?: LabelOverrides;
  /** Follows the system when left out. */
  declare theme?: 'light' | 'dark';

  #texts: ResolvedLabels = resolveLabels();
  #announcement = '';
  #unsubscribe?: () => void;
  readonly #resizeObserver = globalThis.ResizeObserver
    ? new ResizeObserver(() => {
        const { clientWidth: width, clientHeight: height } = this;
        this.toggleAttribute(
          'data-wide',
          width > height && height > 0 && height <= MAX_WIDE_HEIGHT,
        );
        this.onResize?.();
      })
    : undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    this.#resizeObserver?.observe(this);
    this.#subscribe();
    this.requestUpdate();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resizeObserver?.disconnect();
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  protected override willUpdate(changed: PropertyValues): void {
    if (changed.has('labels')) {
      this.#texts = resolveLabels(this.labels);
    }
    if (changed.has('scanner') && this.isConnected) {
      this.#subscribe();
    }
  }

  /** The defaults with the app's own texts. */
  protected get texts(): ResolvedLabels {
    return this.#texts;
  }

  /** Called after every change of the scanner, before drawing. */
  protected onSnapshot?(snapshot: ScannerSnapshot): void;

  protected onResize?(): void;

  /** Not composed: inside the scanner element, its parts stay an implementation detail. */
  protected emit<TName extends keyof StillscanEventMap>(
    name: TName,
    ...[detail]: DetailOf<TName> extends undefined ? [] : [DetailOf<TName>]
  ): boolean {
    return this.dispatchEvent(
      new CustomEvent(name, { detail, bubbles: true, cancelable: true }),
    );
  }

  protected readonly reportError = (error: ScannerError): void => {
    // Nobody waits for the result of something that was called off.
    if (error.code !== 'aborted') {
      this.emit('stillscan-error', { error });
    }
  };

  /**
   * Runs a call to the scanner. Its result tells more than the code that
   * shows up in the snapshot at the same time, see {@link hasPendingCalls}.
   */
  protected async track<T>(call: (scanner: Scanner) => Promise<T>): Promise<T> {
    const { scanner } = this;
    if (!scanner) {
      throw new Error('Set the scanner property first.');
    }
    const count = (change: number): void => {
      pendingCalls.set(scanner, (pendingCalls.get(scanner) ?? 0) + change);
    };
    count(1);
    try {
      return await call(scanner);
    } finally {
      count(-1);
    }
  }

  protected get hasPendingCalls(): boolean {
    return this.scanner ? (pendingCalls.get(this.scanner) ?? 0) > 0 : false;
  }

  /** Says something to screen readers, once they have finished speaking. */
  protected announce(text: string): void {
    // The same text twice is only spoken when the content differs.
    this.#announcement = this.#announcement === text ? `${text}\u00a0` : text;
    this.requestUpdate();
  }

  protected liveRegion(): TemplateResult {
    return html`<div class="spoken" role="status">${this.#announcement}</div>`;
  }

  #subscribe(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = this.scanner?.subscribe((snapshot) => {
      this.onSnapshot?.(snapshot);
      this.requestUpdate();
    });
  }
}
