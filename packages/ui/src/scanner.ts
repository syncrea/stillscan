import type {
  ErrorCode,
  ExportOptions,
  PageInfo,
  Scanner,
  ScannerError,
  ScannerSnapshot,
} from '@syncrea/stillscan';
import {
  css,
  html,
  nothing,
  svg,
  type PropertyDeclarations,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { StillscanElement } from './base-element';
import type { ErrorDetail, PageDetail, ScannedPage } from './events';
import { closeIcon } from './icons';
import type { ErrorText } from './labels';
import { sharedStyles } from './styles';
import type { StillscanViewfinder } from './viewfinder';

/** Where the person came from, and where keeping the page leads back to. */
type Origin = 'camera' | 'pages';

type Screen =
  | { readonly name: 'start' }
  | {
      readonly name: 'camera';
      /** The page being taken again, and where it was opened from. */
      readonly retake?: { readonly pageId: string; readonly origin: Origin };
    }
  | {
      readonly name: 'review' | 'corners';
      readonly pageId: string;
      readonly origin: Origin;
    }
  | { readonly name: 'pages' }
  | { readonly name: 'error'; readonly error: ScannerError }
  | { readonly name: 'discard' };

/** Errors that trying again cannot solve. */
const FINAL_ERRORS: readonly ErrorCode[] = [
  'camera-unsupported',
  'model-invalid',
  'graphics-unavailable',
];

/** Whether the person asked the browser to load as little as possible. Not every browser tells. */
const isSavingData = (): boolean =>
  (
    navigator as Navigator & {
      readonly connection?: { readonly saveData?: boolean };
    }
  ).connection?.saveData === true;

/** Drawing of the start screen: frames still moving, and the page at rest. */
const startDrawing = svg`<svg class="drawing" viewBox="0 0 200 210" fill="none" aria-hidden="true">
  <g stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
    <path opacity=".35" d="m22 40 116-19 23 154-117 18z"/>
    <path opacity=".5" d="m33 30 117-9 11 155-117 9z"/>
    <path opacity=".7" d="m36 28 116-3 5 155-118 4z"/>
  </g>
  <path class="sheet" d="M42 24h116v158H42z"/>
  <path class="lines" d="M56 45h36M56 72h88M56 88h88M56 104h88M56 120h62M120 150h24"/>
  <path class="found" d="M42 24h116v158H42z"/>
  <g class="found"><circle cx="42" cy="24" r="5.5"/><circle cx="158" cy="24" r="5.5"/><circle cx="158" cy="182" r="5.5"/><circle cx="42" cy="182" r="5.5"/></g>
</svg>`;

/**
 * A complete document scanner: camera, hints, capture, corner correction,
 * looks and pages. Give it a `scanner` of the SDK and a size, and listen for
 * `stillscan-complete`.
 *
 * The app owns the scanner. The element starts and stops its camera and
 * clears its pages when the person is done, but never disposes of it.
 *
 * @csspart start - The start screen.
 * @csspart message - The error screen and the question before discarding.
 * @csspart notice - A message over the current screen.
 * @csspart viewfinder - The `<stillscan-viewfinder>`.
 * @csspart review - The `<stillscan-review>`.
 * @csspart corner-editor - The `<stillscan-corner-editor>`.
 * @csspart pages - The `<stillscan-pages>`.
 * @fires stillscan-complete - The finished pages.
 * @fires stillscan-cancel - The person left. All pages are discarded.
 * @fires stillscan-error - Something failed; the element shows it as well.
 */
export class StillscanScanner extends StillscanElement {
  static override properties: PropertyDeclarations = {
    exportOptions: { attribute: false },
    isAutoStarted: { attribute: 'autostart', type: Boolean },
    preload: {},
  };

  /** File format of the finished pages. The SDK's defaults when left out. */
  declare exportOptions?: Partial<ExportOptions>;
  /** Skips the start screen and asks for the camera at once. */
  declare isAutoStarted: boolean;
  /**
   * When to load what finds pages, about 6 MB compressed. `auto`, the default,
   * begins once the element can be seen, so that it is there when the camera
   * starts; not when the browser is set to save data. `none` waits for the
   * camera.
   */
  declare preload: 'auto' | 'none';

  #screen: Screen = { name: 'start' };
  #notice?: ScannerError;
  /** What the person has to wait for. */
  #work?: 'importing' | 'finishing';
  #knownPages: ReadonlySet<string> = new Set();
  #lastError?: ErrorCode;
  /** The viewfinder has said that the picture is taken, so nobody has to say it again. */
  #isTakenTold = false;
  #hasAutoStarted = false;
  #hasInteracted = false;
  #shouldMoveFocus = false;
  #isSeen = false;
  /** The scanner that was asked to load early. Once is enough, also when it fails. */
  #preloaded?: Scanner;
  readonly #visibility = globalThis.IntersectionObserver
    ? new IntersectionObserver((entries) => {
        this.#isSeen = entries.some(({ isIntersecting }) => isIntersecting);
        this.#preload();
      })
    : undefined;

  constructor() {
    super();
    this.isAutoStarted = false;
    this.preload = 'auto';
    const markInteraction = (): void => {
      this.#hasInteracted = true;
    };
    // Before the buttons act on the event.
    for (const type of ['pointerdown', 'keydown', 'click']) {
      this.addEventListener(type, markInteraction, { capture: true });
    }
  }

  /** Opens the camera, as the button on the start screen does. */
  async start(): Promise<void> {
    this.#show({ name: 'camera' });
    await this.#startCamera();
  }

  /** Stops the camera, discards all pages and goes back to the start screen. */
  reset(): void {
    this.scanner?.stop();
    this.scanner?.clearPages();
    this.#notice = undefined;
    this.#show({ name: 'start' });
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#visibility?.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#visibility?.disconnect();
    this.#isSeen = false;
    this.scanner?.stop();
    if (this.#screen.name === 'camera') {
      this.#screen = { name: 'start' };
    }
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (changed.has('scanner')) {
      const snapshot = this.scanner?.snapshot;
      this.#knownPages = new Set(snapshot?.pages.map(({ id }) => id));
      this.#lastError = snapshot?.lastError;
    }
  }

  protected override onSnapshot(snapshot: ScannerSnapshot): void {
    const { pages, status } = snapshot;
    if (status === 'capturing') {
      this.#isTakenTold = false;
    } else if (status === 'processing' && this.#isViewfinderShown) {
      this.#isTakenTold = true;
    }
    const captured = pages.find(
      ({ id, source }) => source.type === 'camera' && !this.#knownPages.has(id),
    );
    this.#knownPages = new Set(pages.map(({ id }) => id));
    if (captured) {
      this.#onCaptured(captured);
    }
    const screen = this.#screen;
    if (
      (screen.name === 'review' || screen.name === 'corners') &&
      !this.#knownPages.has(screen.pageId)
    ) {
      // The app removed the page.
      this.#show(pages.length > 0 ? { name: 'pages' } : { name: 'start' });
    }
    const retake = this.#retake;
    if (retake && !this.#knownPages.has(retake.pageId)) {
      this.#show({ name: 'camera' });
    }
    this.#showNewFailure();
  }

  protected override updated(): void {
    this.#preload();
    if (this.isAutoStarted && this.scanner && !this.#hasAutoStarted) {
      this.#hasAutoStarted = true;
      void this.start();
    }
    if (this.#shouldMoveFocus) {
      this.#shouldMoveFocus = false;
      const target =
        this.renderRoot.querySelector<HTMLElement>('[data-current]');
      // The part draws itself first.
      requestAnimationFrame(() => target?.focus({ preventScroll: true }));
    }
  }

  #preload(): void {
    const { scanner } = this;
    if (
      !scanner ||
      scanner === this.#preloaded ||
      !this.#isSeen ||
      this.preload === 'none' ||
      isSavingData()
    ) {
      return;
    }
    this.#preloaded = scanner;
    if (scanner.snapshot.pageFinding.status === 'not-loaded') {
      // The start tries again and says what is wrong.
      void scanner.preload();
    }
  }

  protected override render(): TemplateResult {
    return html`
      ${this.#viewfinder()}
      ${this.#waitingFor ? this.#waiting(this.#waitingFor) : this.#overlay()}
      ${this.#notice ? this.#noticeBox(this.#notice) : nothing}
      <input
        type="file"
        accept="image/*"
        ?multiple=${this.#retake === undefined}
        hidden
        aria-label=${this.texts.camera.photos}
        @change=${this.#onFiles}
      />
      ${this.liveRegion()}
    `;
  }

  /** The app may import photos as well. */
  get #waitingFor(): 'importing' | 'finishing' | undefined {
    return (
      this.#work ??
      (this.scanner?.snapshot.isImporting ? 'importing' : undefined)
    );
  }

  get #isViewfinderShown(): boolean {
    return this.#screen.name === 'camera' && !this.#waitingFor;
  }

  // --- screens --------------------------------------------------------------

  /** Always there, because the camera keeps its video element while a page is reviewed. */
  #viewfinder(): TemplateResult {
    const isCurrent = this.#isViewfinderShown;
    const { camera, common } = this.texts;
    const pages = this.scanner?.snapshot.pages ?? [];
    const retake = this.#retake;
    return html`<stillscan-viewfinder
      part="viewfinder"
      class=${isCurrent ? '' : 'is-covered'}
      ?data-current=${isCurrent}
      .scanner=${this.scanner}
      .labels=${this.labels}
      .theme=${this.theme}
      .isPaused=${!isCurrent}
      @stillscan-error=${this.#onCameraError}
    >
      <button slot="start" class="quiet" @click=${this.#choosePhotos}>
        ${camera.photos}
      </button>
      ${
        retake
          ? html`<button
              slot="end"
              class="quiet"
              @click=${() => this.#show({ name: 'review', ...retake })}
            >
              ${common.back}
            </button>`
          : pages.length > 0
            ? html`<button
                slot="end"
                class="stack"
                aria-label=${camera.openPages(pages.length)}
                @click=${this.#openPages}
              >
                <span>${pages.length}</span>
              </button>`
            : html`<button slot="end" class="quiet" @click=${this.#cancel}>
                ${common.cancel}
              </button>`
      }
    </stillscan-viewfinder>`;
  }

  #overlay(): TemplateResult | typeof nothing {
    const screen = this.#screen;
    switch (screen.name) {
      case 'camera':
        return nothing;
      case 'start':
        return this.#startScreen();
      case 'review':
        return html`<stillscan-review
          part="review"
          class="cover"
          data-current
          .scanner=${this.scanner}
          .labels=${this.labels}
          .theme=${this.theme}
          .pageId=${screen.pageId}
          @stillscan-error=${this.#onPartError}
          @stillscan-keep=${() => this.#keep(screen.origin)}
          @stillscan-retake=${({
            detail: { pageId },
          }: CustomEvent<PageDetail>) =>
            this.#openCamera({ pageId, origin: screen.origin })}
          @stillscan-edit-corners=${() =>
            this.#show({ ...screen, name: 'corners' })}
        ></stillscan-review>`;
      case 'corners': {
        const goBack = (): void => this.#show({ ...screen, name: 'review' });
        return html`<stillscan-corner-editor
          part="corner-editor"
          class="cover"
          data-current
          .scanner=${this.scanner}
          .labels=${this.labels}
          .theme=${this.theme}
          .pageId=${screen.pageId}
          @stillscan-error=${this.#onPartError}
          @stillscan-back=${goBack}
          @stillscan-corners-applied=${goBack}
        ></stillscan-corner-editor>`;
      }
      case 'pages':
        return html`<stillscan-pages
          part="pages"
          class="cover"
          data-current
          .scanner=${this.scanner}
          .labels=${this.labels}
          .theme=${this.theme}
          @stillscan-error=${this.#onPartError}
          @stillscan-open-page=${({
            detail: { pageId },
          }: CustomEvent<PageDetail>) =>
            this.#show({ name: 'review', pageId, origin: 'pages' })}
          @stillscan-add-page=${() => this.#openCamera()}
          @stillscan-done=${this.#finish}
          @stillscan-cancel=${this.#cancel}
        ></stillscan-pages>`;
      case 'error':
        return this.#errorScreen(screen.error);
      case 'discard':
        return this.#discardScreen();
    }
  }

  #startScreen(): TemplateResult {
    const { start, common } = this.texts;
    return html`<section class="cover start" part="start">
      <div class="message">
        ${startDrawing}
        <div class="words">
          <h2 tabindex="-1" data-current>${start.title}</h2>
          <p>${start.text}</p>
        </div>
      </div>
      <div class="controls">
        <button class="main" @click=${() => this.start()}>
          ${start.startCamera}
        </button>
        <button class="side" @click=${this.#choosePhotos}>
          ${start.choosePhotos}
        </button>
        <button class="quiet" @click=${this.#cancel}>${common.cancel}</button>
      </div>
    </section>`;
  }

  #errorText({ code }: ScannerError): ErrorText {
    const { errors } = this.texts;
    return code === 'camera-unsupported' && !isSecureContext
      ? errors['insecure-page']
      : errors[code];
  }

  #errorScreen(error: ScannerError): TemplateResult {
    const { start, common, camera, pages: pageTexts } = this.texts;
    const { title, text } = this.#errorText(error);
    const canRetry = !FINAL_ERRORS.includes(error.code);
    const pageCount = this.scanner?.snapshot.pages.length ?? 0;
    const cameras =
      this.renderRoot.querySelector<StillscanViewfinder>('stillscan-viewfinder')
        ?.cameras ?? [];
    return html`<section class="cover" part="message">
      <div class="message">
        <div class="words">
          <h2 tabindex="-1" data-current>${title}</h2>
          <p>
            ${text}
            ${
              error.code === 'resolution-too-low' && 'granted' in error
                ? common.grantedResolution(error.granted)
                : nothing
            }
          </p>
        </div>
      </div>
      <div class="controls">
        ${
          canRetry
            ? html`<button class="main" @click=${() => this.#openCamera()}>
                ${common.retry}
              </button>`
            : nothing
        }
        ${
          canRetry && cameras.length > 1
            ? html`<select
                class="side"
                aria-label=${camera.chooseCamera}
                @change=${(event: Event) =>
                  this.#openCamera(
                    undefined,
                    (event.target as HTMLSelectElement).value,
                  )}
              >
                <option value="" selected disabled hidden>
                  ${camera.chooseCamera}
                </option>
                ${cameras.map(
                  ({ deviceId, label }, i) =>
                    html`<option value=${deviceId}>
                      ${label || camera.unnamedCamera(i + 1)}
                    </option>`,
                )}
              </select>`
            : nothing
        }
        <button
          class=${canRetry ? 'side' : 'main'}
          @click=${this.#choosePhotos}
        >
          ${start.choosePhotos}
        </button>
        ${
          pageCount > 0
            ? html`<button class="quiet" @click=${this.#openPages}>
                ${pageTexts.title(pageCount)}
              </button>`
            : html`<button class="quiet" @click=${this.#cancel}>
                ${common.cancel}
              </button>`
        }
      </div>
    </section>`;
  }

  #discardScreen(): TemplateResult {
    const { discard } = this.texts;
    const pageCount = this.scanner?.snapshot.pages.length ?? 0;
    return html`<section class="cover" part="message">
      <div class="message">
        <div class="words">
          <h2 tabindex="-1" data-current>${discard.title(pageCount)}</h2>
          <p>${discard.text}</p>
        </div>
      </div>
      <div class="controls">
        <button class="main" @click=${this.#openPages}>${discard.keep}</button>
        <button class="side danger" @click=${this.#leave}>
          ${discard.confirm}
        </button>
      </div>
    </section>`;
  }

  #waiting(work: 'importing' | 'finishing'): TemplateResult {
    return html`<div class="cover waiting">
      <div class="spinner"></div>
      <p>${this.texts.common[work]}</p>
    </div>`;
  }

  #noticeBox(error: ScannerError): TemplateResult {
    const { title, text } = this.#errorText(error);
    return html`<div class="notice" part="notice" role="alert">
      <div>
        <strong>${title}</strong>
        <p>${text}</p>
      </div>
      <button
        aria-label=${this.texts.common.dismiss}
        @click=${this.#dismissNotice}
      >
        ${closeIcon}
      </button>
    </div>`;
  }

  // --- moving between screens -----------------------------------------------

  get #retake(): Extract<Screen, { name: 'camera' }>['retake'] {
    return this.#screen.name === 'camera' ? this.#screen.retake : undefined;
  }

  #show(screen: Screen): void {
    this.#screen = screen;
    this.#notice = undefined;
    this.scanner?.setRetake(this.#retake?.pageId);
    // Never takes the focus from another part of the app.
    const { activeElement } = document;
    this.#shouldMoveFocus =
      this.#hasInteracted &&
      (activeElement === null ||
        activeElement === document.body ||
        this.matches(':focus-within'));
    this.requestUpdate();
  }

  #openCamera(
    retake?: { readonly pageId: string; readonly origin: Origin },
    deviceId?: string,
  ): void {
    this.#show({ name: 'camera', ...(retake && { retake }) });
    if (this.scanner?.snapshot.status === 'idle' || deviceId) {
      void this.#startCamera(deviceId);
    }
  }

  async #startCamera(deviceId?: string): Promise<void> {
    await this.updateComplete;
    const viewfinder = this.renderRoot.querySelector<StillscanViewfinder>(
      'stillscan-viewfinder',
    );
    await viewfinder?.start(deviceId);
    if (this.#screen.name === 'start') {
      // The person left while the browser was asking.
      this.scanner?.stop();
      return;
    }
    this.#showNewFailure();
  }

  /** Also called for a capture that was still running when the person left the camera. */
  #onCaptured({ id: pageId }: PageInfo): void {
    if (!this.#isTakenTold) {
      this.announce(this.texts.camera.captured);
    }
    const screen = this.#screen;
    if (screen.name === 'camera') {
      const origin = screen.retake?.origin ?? 'camera';
      this.#show({ name: 'review', pageId, origin });
    } else if (
      screen.name === 'review' &&
      !this.#knownPages.has(screen.pageId)
    ) {
      // Went back from a retake a moment too late: the new picture has replaced the old one.
      this.#show({ ...screen, pageId });
    }
  }

  #keep(origin: Origin): void {
    // After a photo was chosen on the start screen there is no camera to return to.
    if (origin === 'camera' && this.scanner?.snapshot.status !== 'idle') {
      this.#openCamera();
    } else {
      this.#show({ name: 'pages' });
    }
  }

  readonly #openPages = (): void => this.#show({ name: 'pages' });

  readonly #cancel = (): void => {
    if ((this.scanner?.snapshot.pages.length ?? 0) > 0) {
      this.#show({ name: 'discard' });
    } else {
      this.#leave();
    }
  };

  readonly #leave = (): void => {
    this.reset();
    this.emit('stillscan-cancel');
  };

  // --- work -----------------------------------------------------------------

  #startWork(work: 'importing' | 'finishing'): void {
    this.#work = work;
    this.#notice = undefined;
    this.announce(this.texts.common[work]);
  }

  readonly #choosePhotos = (): void => {
    this.renderRoot
      .querySelector<HTMLInputElement>('input[type=file]')
      ?.click();
  };

  readonly #onFiles = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    // So that choosing the same photo again is noticed.
    input.value = '';
    const { scanner } = this;
    if (files.length === 0 || !scanner) {
      return;
    }
    const retake = this.#retake;
    const origin =
      retake?.origin ?? (this.#screen.name === 'camera' ? 'camera' : 'pages');
    this.#startWork('importing');
    const before = this.#knownPages;
    const imported: PageInfo[] = [];
    let failure: ScannerError | undefined;
    await this.track(async () => {
      // One after the other: several large photos at once would not fit into a phone's memory.
      for (const file of files) {
        const result = await scanner.importImage(
          file,
          retake ? { replacePageId: retake.pageId } : {},
        );
        if (result.success) {
          imported.push(result.value);
        } else {
          failure ??= result.error;
        }
      }
    });
    this.#work = undefined;
    const [first] = imported;
    // A capture that was running when the photos were chosen may have added one more.
    const added = scanner.snapshot.pages.filter(({ id }) => !before.has(id));
    if (first && added.length === 1) {
      this.#show({ name: 'review', pageId: first.id, origin });
    } else if (first) {
      this.#show({ name: 'pages' });
    }
    if (failure) {
      this.#fail(failure, false);
    }
    this.#showNewFailure();
    this.requestUpdate();
  };

  /** A page that is just being taken or made belongs to the result. */
  #captureEnded(scanner: Scanner): Promise<void> {
    return new Promise((resolve) => {
      const unsubscribe = scanner.subscribe(check);
      function check(): void {
        const { status } = scanner.snapshot;
        if (status !== 'capturing' && status !== 'processing') {
          unsubscribe();
          resolve();
        }
      }
      check();
    });
  }

  readonly #finish = async (): Promise<void> => {
    const { scanner } = this;
    if (!scanner || this.#work) {
      return;
    }
    this.#startWork('finishing');
    await this.#captureEnded(scanner);
    // The person is done with the camera, also when the app keeps the pages.
    scanner.stop();
    const pages: ScannedPage[] = [];
    let failure: ScannerError | undefined;
    for (const info of scanner.snapshot.pages) {
      const result = await this.track(() =>
        scanner.exportPage(info.id, this.exportOptions),
      );
      if (!result.success) {
        failure = result.error;
        break;
      }
      pages.push({ image: result.value, info });
    }
    this.#work = undefined;
    this.requestUpdate();
    if (failure) {
      this.#fail(failure, false);
    } else if (this.emit('stillscan-complete', { pages })) {
      this.reset();
    }
  };

  // --- errors ---------------------------------------------------------------

  /**
   * Shows a failure that no call returns, such as a model that does not load.
   * While a call is under way it waits, because the result of that call says
   * what failed. A camera that ends is nobody's call.
   */
  #showNewFailure(): void {
    const { lastFailure, status } = this.scanner?.snapshot ?? {};
    const code = lastFailure?.code;
    if (code === this.#lastError) {
      return;
    }
    if (!lastFailure) {
      this.#lastError = undefined;
    } else if (code === 'camera-ended' || !this.hasPendingCalls) {
      this.#fail(
        lastFailure,
        status === 'idle' && this.#screen.name === 'camera',
      );
    }
  }

  #fail(error: ScannerError, isScreen: boolean): void {
    // Also when a call returned it: the snapshot must not tell it again.
    this.#lastError = this.scanner?.snapshot.lastError;
    if (error.code === 'aborted') {
      return;
    }
    // The viewfinder says so itself, as long as it lasts.
    const isTold =
      error.code === 'model-load-failed' && this.#screen.name === 'camera';
    if (isScreen) {
      this.#show({ name: 'error', error });
    } else if (!isTold) {
      this.#notice = error;
      this.requestUpdate();
    }
    this.emit('stillscan-error', { error });
  }

  readonly #dismissNotice = (): void => {
    this.#notice = undefined;
    this.requestUpdate();
    this.renderRoot
      .querySelector<HTMLElement>('[data-current]')
      ?.focus({ preventScroll: true });
  };

  /** The event of a part becomes the element's own, once it is shown. */
  readonly #onPartError = (event: CustomEvent<ErrorDetail>): void => {
    event.stopPropagation();
    this.#fail(event.detail.error, false);
  };

  readonly #onCameraError = (event: CustomEvent<ErrorDetail>): void => {
    event.stopPropagation();
    if (this.#screen.name === 'camera') {
      const isOff = this.scanner?.snapshot.status === 'idle';
      this.#fail(event.detail.error, isOff);
    }
  };

  static override styles = [
    ...sharedStyles,
    css`
      .cover,
      stillscan-viewfinder {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
      }
      /* Not display: none, which would let some browsers pause the camera. */
      .is-covered {
        visibility: hidden;
      }
      section {
        display: flex;
        flex-direction: column;
        overflow: auto;
        background: var(--_surface);
      }
      .message {
        flex: 1 0 auto;
        display: grid;
        align-content: center;
        justify-items: start;
        gap: calc(var(--_space) * 8);
        padding: calc(var(--_space) * 8 + var(--_safe-top))
          calc(var(--_space) * 6) calc(var(--_space) * 4);
      }
      .words {
        display: grid;
        gap: calc(var(--_space) * 3);
        max-width: 34em;
      }
      section h2 {
        font-size: 1.75em;
        font-weight: var(--_font-weight-strong);
        line-height: 1.1;
        letter-spacing: -0.025em;
        text-wrap: balance;
      }
      section p {
        color: var(--_text-soft);
        font-size: 1.0625em;
        text-wrap: pretty;
      }
      section .controls {
        gap: calc(var(--_space) * 2.5);
      }
      .danger {
        color: var(--_danger);
      }
      select.side {
        appearance: none;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: var(--_font-weight-control);
        text-align: center;
        text-align-last: center;
      }
      .start {
        --_focus: var(--_start-text);
        background: var(--_start-background);
        color: var(--_start-text);
      }
      .start p {
        color: inherit;
      }
      .start .main {
        background: var(--_start-text);
        color: var(--_start-background);
      }
      .start .side {
        border-color: currentColor;
      }
      .drawing {
        width: 100%;
        max-width: 230px;
        height: auto;
        max-height: 34vh;
        margin-inline-start: -10px;
      }
      .sheet {
        fill: var(--_paper);
      }
      .lines {
        stroke: var(--_line);
        stroke-width: 3px;
      }
      .found {
        stroke: var(--_outline-color);
        stroke-width: 3px;
        stroke-linejoin: round;
      }
      .found circle {
        fill: var(--_handle-color);
      }
      .stack {
        --_focus: var(--_on-camera);
        display: grid;
        place-items: center;
        min-width: 56px;
        min-height: 64px;
        color: var(--_camera-surface);
        font-weight: var(--_font-weight-strong);
      }
      .stack span {
        display: grid;
        place-items: center;
        min-width: 38px;
        min-height: 52px;
        border-radius: var(--_page-radius);
        background: var(--_paper);
      }
      stillscan-viewfinder .quiet {
        --_focus: var(--_on-camera);
        font-weight: var(--_font-weight);
        font-size: 0.9375em;
      }
      .waiting {
        display: grid;
        place-content: center;
        justify-items: center;
        gap: calc(var(--_space) * 4);
        background: var(--_surface);
      }
      .notice {
        position: absolute;
        top: calc(var(--_space) * 3 + var(--_safe-top));
        left: calc(var(--_space) * 3);
        right: calc(var(--_space) * 3);
        display: flex;
        gap: calc(var(--_space) * 2);
        max-width: 480px;
        max-height: 70%;
        margin-inline: auto;
        padding: calc(var(--_space) * 3);
        padding-inline-start: calc(var(--_space) * 4);
        overflow: auto;
        border-radius: var(--_radius);
        background: var(--_surface-raised);
        color: var(--_text);
        box-shadow: var(--_shadow);
      }
      .notice div {
        flex: 1;
      }
      .notice strong {
        font-weight: var(--_font-weight-strong);
      }
      .notice p {
        color: var(--_text-soft);
        font-size: 0.9375em;
      }
      .notice button {
        display: grid;
        place-items: center;
        flex: none;
        width: 44px;
        height: 44px;
        margin: calc(var(--_space) * -1);
      }
      :host([data-wide]) .notice {
        margin-inline: 0 auto;
      }
      :host([data-wide]) section {
        display: grid;
        grid-template: minmax(0, 1fr) / minmax(0, 1fr) minmax(240px, 34%);
      }
      :host([data-wide]) .message {
        grid-auto-flow: column;
        justify-content: start;
        align-items: center;
        padding-left: calc(var(--_space) * 6 + var(--_safe-left));
      }
      :host([data-wide]) .drawing {
        width: 150px;
        max-height: 60vh;
      }
      :host([data-wide]) section .controls {
        align-content: center;
        padding-right: calc(var(--_space) * 4.5 + var(--_safe-right));
      }
    `,
  ];
}
