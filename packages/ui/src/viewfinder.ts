import type {
  Quad,
  Result,
  ScannerCamera,
  ScannerSnapshot,
  ScannerStatus,
  Size,
} from '@syncrea/stillscan';
import {
  css,
  html,
  nothing,
  svg,
  type PropertyDeclarations,
  type TemplateResult,
} from 'lit';
import { StillscanElement } from './base-element';
import {
  chooseFit,
  mapQuad,
  placePicture,
  quadPoints,
  toBox,
} from './geometry';
import { createHintAnnouncer } from './hint-announcer';
import { cameraIcon, lightIcon } from './icons';
import { sharedStyles } from './styles';

/**
 * Longest time the shutter waits for the first look after a pause or a
 * capture, in milliseconds. Before it, the scanner does not know where the page is and
 * would take the whole picture, and the button that ends a pause can lie
 * where the shutter appears.
 */
const LOOK_TIME = 500;

/** From the cache the model is there faster than anybody could read that it is loading, in milliseconds. */
const QUIET_LOADING = 300;

/** Where the shaky frames lie around the page before the picture is good, as shares of `MAX_SHAKE`. */
const SHAKES: readonly Quad[] = [
  [-1, -0.7, -0.6, -1, -0.9, -0.5, -0.7, -0.8],
  [0.8, -0.9, 1, -0.6, 0.6, -1, 0.9, -0.5],
  [-0.6, 0.6, -0.9, 0.5, -0.5, 0.8, -1, 0.7],
  [0.5, 0.4, 0.6, 0.7, 0.8, 0.4, 0.4, 0.6],
].map(([a, b, c, d, e, f, g, h]) => ({
  topLeft: { x: a, y: b },
  topRight: { x: c, y: d },
  bottomRight: { x: e, y: f },
  bottomLeft: { x: g, y: h },
}));

/** In CSS pixels. */
const MAX_SHAKE = 14;

const pointList = (quad: Quad): string =>
  quadPoints(quad)
    .map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');

/**
 * The live picture with the outline of the page, one hint, and the shutter.
 *
 * Starts the camera when `start()` is called and captures through the
 * scanner; the new page shows up in the scanner's snapshot. Once a picture is
 * taken, the live picture freezes until its page is ready.
 *
 * @slot start - Left of the shutter.
 * @slot end - Right of the shutter.
 * @csspart video - The live picture.
 * @csspart hint - The hint.
 * @csspart bar - The bar with the shutter.
 * @csspart shutter - The shutter.
 * @csspart tool - The buttons over the picture: auto, light, camera.
 * @fires stillscan-error - The camera did not start, or a capture failed.
 */
export class StillscanViewfinder extends StillscanElement {
  static override properties: PropertyDeclarations = {
    isPaused: { attribute: 'paused', type: Boolean },
  };

  /**
   * Pauses the scanner but keeps the camera on, for example under another
   * screen. A capture that is running is still finished.
   */
  declare isPaused: boolean;

  #cameras: readonly ScannerCamera[] = [];
  /** The camera the person chose, for the next start. */
  #chosenId?: string;
  /** Whether the scanner's pause is this element's doing. */
  #hasPaused = false;
  /** Runs after a pause or a capture until a page is seen, at most for `LOOK_TIME`. */
  #lookTimer?: ReturnType<typeof setTimeout>;
  /** Runs while the camera is on and pages cannot be found yet, at most for `QUIET_LOADING`. */
  #loadingTimer?: ReturnType<typeof setTimeout>;
  #isLoadingShown = false;
  /** The status of the last snapshot, to notice the moment a picture is taken. */
  #status?: ScannerStatus;
  readonly #announcer = createHintAnnouncer((text) => this.announce(text));

  constructor() {
    super();
    this.isPaused = false;
  }

  /** Asks for the camera and shows it. Also restarts it, for example with another camera. */
  async start(deviceId = this.#chosenId): Promise<Result<unknown>> {
    await this.updateComplete;
    const video = this.renderRoot.querySelector('video');
    if (!video) {
      throw new Error('Add the viewfinder to the page before starting it.');
    }
    this.#chosenId = deviceId;
    const result = await this.track(async (scanner) => {
      const started = await scanner.start(video, deviceId ? { deviceId } : {});
      // Names and further cameras are only known once the camera was allowed.
      this.#cameras = await scanner.listCameras();
      return started;
    });
    this.requestUpdate();
    if (!result.success) {
      this.reportError(result.error);
    }
    return result;
  }

  /** The cameras to choose from. Empty until the camera was allowed. */
  get cameras(): readonly ScannerCamera[] {
    return this.#cameras;
  }

  /** Moves the focus to the shutter. */
  override focus(options?: FocusOptions): void {
    this.renderRoot
      .querySelector<HTMLButtonElement>('.shutter')
      ?.focus(options);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#announcer.stop();
    this.#resume();
    this.#endLook();
    this.#endLoading();
  }

  protected override onSnapshot({
    status,
    pageFinding,
  }: ScannerSnapshot): void {
    this.#watchLoading(
      status !== 'idle' &&
        status !== 'starting' &&
        (pageFinding.status === 'loading' ||
          pageFinding.status === 'not-loaded'),
    );
    const wasProcessing = this.#status === 'processing';
    this.#status = status;
    if (wasProcessing && status !== 'processing') {
      this.#release();
      this.#startLook();
    } else if (!wasProcessing && status === 'processing') {
      this.#freeze();
      if (!this.isPaused) {
        // At once, unlike a hint: now the phone can be lowered.
        this.announce(this.#processingText);
      }
    }
  }

  protected override updated(): void {
    this.#announcer.update(
      this.isPaused || this.#isProcessing ? undefined : this.#hint(),
    );
    this.#syncPause();
    this.#drawOutline();
  }

  protected override onResize(): void {
    this.requestUpdate();
  }

  protected override render(): TemplateResult {
    const { snapshot } = this.scanner ?? {};
    const isCapturing = snapshot?.status === 'capturing';
    const isOn = snapshot?.status === 'running' || isCapturing;
    const isProcessing = this.#isProcessing;
    const progress = isCapturing
      ? snapshot.pictureProgress
      : (snapshot?.autoCapture.progress ?? 0);
    const hint = this.#hint();
    const isPreparing = this.#isPreparing;
    const line = isPreparing
      ? this.#loadingProgress
      : isOn
        ? (snapshot?.pictureProgress ?? 0)
        : 0;
    return html`
      <div class="view" ?data-taken=${isProcessing}>
        <video
          part="video"
          class=${this.#fit()}
          playsinline
          muted
          aria-hidden="true"
          tabindex="-1"
          @resize=${() => this.requestUpdate()}
        ></video>
        <canvas class="still ${this.#fit()}" aria-hidden="true"></canvas>
        <div class="shade"></div>
        <svg class="outline" aria-hidden="true">
          ${SHAKES.map(() => svg`<polygon class="shake"/>`)}
          <polygon class="page" />
          ${[0, 1, 2, 3].map(() => svg`<circle/>`)}
        </svg>
        ${
          hint
            ? html`<div class="hint" part="hint">
                ${
                  isProcessing || isPreparing
                    ? html`<span class="spinner"></span>`
                    : nothing
                }
                <span aria-hidden="true">${hint}</span>
                ${
                  this.#isWithoutFinding
                    ? html`<button class="retry" @click=${this.#retryLoading}>
                        ${this.texts.common.retry}
                      </button>`
                    : nothing
                }
                ${
                  isProcessing || line === undefined
                    ? nothing
                    : html`<span
                        class="quality"
                        style="transform:scaleX(${line})"
                      ></span>`
                }
              </div>`
            : nothing
        }
        ${isOn && snapshot ? this.#tools(snapshot) : nothing}
      </div>
      <div class="bar" part="bar">
        <div><slot name="start"></slot></div>
        <button
          class="shutter"
          part="shutter"
          aria-label=${this.texts.camera.shutter}
          aria-disabled=${String(!this.#canCapture)}
          ?data-busy=${isCapturing}
          ?data-taken=${isProcessing}
          @click=${this.#capture}
        >
          <svg class="ring" aria-hidden="true">
            <rect
              x="2"
              y="2"
              pathLength="100"
              style="stroke-dashoffset:${100 - 100 * progress}"
            />
          </svg>
          <span class="button"></span>
        </button>
        <div><slot name="end"></slot></div>
      </div>
      ${this.liveRegion()}
    `;
  }

  #tools({ autoCapture, camera }: ScannerSnapshot): TemplateResult {
    const { auto, light, chooseCamera, unnamedCamera } = this.texts.camera;
    return html`<div class="tools">
      <button
        class="tool auto"
        part="tool"
        aria-pressed=${String(autoCapture.isEnabled)}
        @click=${() => this.scanner?.setAutoCapture(!autoCapture.isEnabled)}
      >
        ${auto}
      </button>
      <span></span>
      ${
        camera?.hasTorch
          ? html`<button
              class="tool"
              part="tool"
              aria-label=${light}
              aria-pressed=${String(camera.isTorchOn)}
              @click=${() => this.#setLight(!camera.isTorchOn)}
            >
              ${lightIcon}
            </button>`
          : nothing
      }
      ${
        this.#cameras.length > 1
          ? html`<label class="tool choose" part="tool">
              ${cameraIcon}
              <select aria-label=${chooseCamera} @change=${this.#chooseCamera}>
                <option value="" ?selected=${!camera?.deviceId} disabled hidden>
                  ${chooseCamera}
                </option>
                ${this.#cameras.map(
                  ({ deviceId, label }, i) =>
                    html`<option
                      value=${deviceId}
                      ?selected=${deviceId === camera?.deviceId}
                    >
                      ${label || unnamedCamera(i + 1)}
                    </option>`,
                )}
              </select>
            </label>`
          : nothing
      }
    </div>`;
  }

  #hint(): string | undefined {
    const { hints, camera } = this.texts;
    const { snapshot } = this.scanner ?? {};
    if (!snapshot || snapshot.status === 'idle') {
      return undefined;
    }
    if (snapshot.status === 'starting') {
      return camera.starting;
    }
    if (snapshot.status === 'capturing') {
      // Says why it takes longer than usual.
      return snapshot.hint === 'hold-longer'
        ? hints['hold-longer']
        : camera.capturing;
    }
    if (snapshot.status === 'processing') {
      return this.#processingText;
    }
    if (this.#isWithoutFinding) {
      return camera.notFinding;
    }
    if (this.#isPreparing) {
      return camera.preparing;
    }
    const { hint, autoCapture, retakePageId } = snapshot;
    const isFine = hint === 'ready' || hint === 'hold-still';
    if (isFine && autoCapture.isEnabled && autoCapture.isWaitingForChange) {
      return retakePageId === undefined ? camera.nextPage : camera.retake;
    }
    if (hint === 'ready' && !autoCapture.isEnabled) {
      return camera.readyToTap;
    }
    return hint && hints[hint];
  }

  get #processingText(): string {
    const { processing, processingLater } = this.texts.camera;
    return this.scanner?.snapshot.pageFinding.status === 'loading'
      ? processingLater
      : processing;
  }

  // --- loading the model ----------------------------------------------------

  /** Whether the hint says that pages cannot be found yet. */
  get #isPreparing(): boolean {
    return this.#isLoadingShown && this.scanner?.snapshot.status === 'running';
  }

  get #isWithoutFinding(): boolean {
    const { status, pageFinding } = this.scanner?.snapshot ?? {};
    return status === 'running' && pageFinding?.status === 'failed';
  }

  /** Nothing when nobody knows how much is still to come. */
  get #loadingProgress(): number | undefined {
    const pageFinding = this.scanner?.snapshot.pageFinding;
    return pageFinding?.status === 'loading' ? pageFinding.progress : undefined;
  }

  #watchLoading(isLoading: boolean): void {
    if (!isLoading) {
      this.#endLoading();
    } else if (!this.#isLoadingShown) {
      this.#loadingTimer ??= setTimeout(() => {
        this.#isLoadingShown = true;
        this.requestUpdate();
      }, QUIET_LOADING);
    }
  }

  #endLoading(): void {
    clearTimeout(this.#loadingTimer);
    this.#loadingTimer = undefined;
    this.#isLoadingShown = false;
  }

  readonly #retryLoading = (): void => {
    // The button is gone in a moment, and the focus with it.
    this.focus({ preventScroll: true });
    // The snapshot tells how it goes.
    void this.track((scanner) => scanner.preload());
  };

  /** Also after a start, which ends every pause. */
  #syncPause(): void {
    if (!this.isPaused) {
      this.#resume();
    } else if (this.scanner && !this.scanner.snapshot.isPaused) {
      this.scanner.pause();
      this.#hasPaused = this.scanner.snapshot.isPaused;
    }
  }

  #startLook(): void {
    this.#endLook();
    this.#lookTimer = setTimeout(() => {
      this.#endLook();
      this.requestUpdate();
    }, LOOK_TIME);
    this.requestUpdate();
  }

  #endLook(): void {
    clearTimeout(this.#lookTimer);
    this.#lookTimer = undefined;
  }

  get #canCapture(): boolean {
    const { status, outline } = this.scanner?.snapshot ?? {};
    return (
      status === 'running' &&
      !this.isPaused &&
      (this.#lookTimer === undefined || outline !== undefined)
    );
  }

  /** Leaves a pause alone that the app asked for. */
  #resume(): void {
    if (this.#hasPaused) {
      this.#hasPaused = false;
      this.scanner?.resume();
      this.#startLook();
    }
  }

  readonly #capture = async (): Promise<void> => {
    if (!this.#canCapture) {
      return;
    }
    const result = await this.track((scanner) => scanner.capture());
    if (!result.success) {
      this.reportError(result.error);
    }
  };

  #setLight(isOn: boolean): void {
    // When it does not work, the button simply stays as it is.
    void this.track((scanner) => scanner.setTorch(isOn));
  }

  readonly #chooseCamera = (event: Event): void => {
    void this.start((event.target as HTMLSelectElement).value);
  };

  // --- the taken picture ----------------------------------------------------

  get #isProcessing(): boolean {
    return this.scanner?.snapshot.status === 'processing';
  }

  /**
   * Copies the live picture as it is now. The camera goes on below it, because
   * a paused video takes a moment to come back.
   */
  #freeze(): void {
    const video = this.renderRoot.querySelector('video');
    const canvas = this.renderRoot.querySelector('canvas');
    if (!video || !canvas) {
      return;
    }
    // Safari knows the size a moment before the first picture, and draws black until then.
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return;
    }
    const size = { width: video.videoWidth, height: video.videoHeight };
    const { scale } = placePicture(size, this.#box(), this.#fit());
    // No more pixels than the screen shows: the camera's own size takes 50 MB.
    const share = Math.min(1, scale * devicePixelRatio);
    canvas.width = Math.round(size.width * share) || 0;
    canvas.height = Math.round(size.height * share) || 0;
    if (canvas.width > 0 && canvas.height > 0) {
      canvas
        .getContext('2d')
        ?.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
  }

  #release(): void {
    const canvas = this.renderRoot.querySelector('canvas');
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  // --- the outline ----------------------------------------------------------

  #box(): Size {
    const view = this.renderRoot?.querySelector('.view');
    return { width: view?.clientWidth ?? 0, height: view?.clientHeight ?? 0 };
  }

  #fit(): 'cover' | 'contain' {
    const { camera, outline } = this.scanner?.snapshot ?? {};
    const picture = camera?.size ?? outline?.pictureSize;
    return picture ? chooseFit(picture, this.#box()) : 'cover';
  }

  /** The scanner moves the outline smoothly itself, so it is drawn where it is. */
  #drawOutline(): void {
    const outline =
      this.isPaused || this.#isProcessing
        ? undefined
        : this.scanner?.snapshot.outline;
    this.renderRoot
      .querySelector('.outline')
      ?.classList.toggle('is-visible', outline !== undefined);
    if (outline) {
      const { quad, pictureSize } = outline;
      const placement = placePicture(pictureSize, this.#box(), this.#fit());
      this.#paint(mapQuad(quad, (point) => toBox(point, placement)));
    }
  }

  #paint(quad: Quad): void {
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const progress = this.scanner?.snapshot.pictureProgress ?? 0;
    // The frames only show while a picture of the page is being collected.
    const shake = isStill || progress === 0 ? 0 : MAX_SHAKE * (1 - progress);
    this.renderRoot
      .querySelector('.page')
      ?.setAttribute('points', pointList(quad));
    this.renderRoot.querySelectorAll('.shake').forEach((polygon, i) => {
      const offsets = SHAKES[i];
      const shaken = mapQuad(quad, ({ x, y }, corner) => ({
        x: x + offsets[corner].x * shake,
        y: y + offsets[corner].y * shake,
      }));
      polygon.setAttribute('points', shake > 0.5 ? pointList(shaken) : '');
    });
    this.renderRoot.querySelectorAll('circle').forEach((circle, i) => {
      const { x, y } = quadPoints(quad)[i];
      circle.setAttribute('cx', x.toFixed(1));
      circle.setAttribute('cy', y.toFixed(1));
    });
  }

  static override styles = [
    ...sharedStyles,
    css`
      :host {
        --_focus: var(--_on-camera);
        display: grid;
        grid-template: minmax(0, 1fr) auto / minmax(0, 1fr);
        background: var(--_camera-surface);
        color: var(--_on-camera);
      }
      .view {
        position: relative;
        overflow: hidden;
      }
      video,
      .still,
      .shade,
      .shade::before,
      .outline {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
      }
      video,
      .still {
        object-fit: cover;
      }
      .contain {
        object-fit: contain;
      }
      .still,
      .shade {
        visibility: hidden;
      }
      .view[data-taken] .still,
      .view[data-taken] .shade {
        visibility: inherit;
      }
      .shade {
        background: rgb(0 0 0 / 0.35);
      }
      /* The shutter: one short flash when the picture is taken. */
      .shade::before {
        content: '';
        background: var(--_on-camera);
        opacity: 0;
      }
      .view[data-taken] .shade::before {
        animation: flash 320ms ease-out;
      }
      @keyframes flash {
        from {
          opacity: 0.85;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .view[data-taken] .shade::before {
          animation: none;
        }
      }
      .outline {
        fill: none;
        stroke-linejoin: round;
        opacity: 0;
        transition: opacity var(--_duration);
        pointer-events: none;
      }
      .outline.is-visible {
        opacity: 1;
      }
      .page {
        stroke: var(--_outline-color);
        stroke-width: var(--_outline-width);
      }
      .shake {
        stroke: var(--_on-camera);
        stroke-width: 1.5px;
        opacity: 0.45;
      }
      circle {
        r: calc(var(--_handle-size) / 2 - 1.5px);
        fill: var(--_handle-color);
        stroke: var(--_outline-color);
        stroke-width: var(--_outline-width);
      }
      .hint {
        position: absolute;
        top: calc(var(--_space) * 5 + var(--_safe-top));
        left: calc(var(--_space) * 5 + var(--_safe-left));
        right: calc(var(--_space) * 5);
        max-width: 420px;
        margin-inline: auto;
        padding: calc(var(--_space) * 2.75) calc(var(--_space) * 4);
        overflow: hidden;
        border-radius: var(--_hint-radius);
        background: var(--_hint-background);
        color: var(--_hint-text);
        font-weight: var(--_font-weight-control);
        line-height: 1.3;
        text-align: center;
        text-wrap: balance;
      }
      .hint .spinner {
        display: inline-block;
        width: 1em;
        height: 1em;
        margin-inline-end: calc(var(--_space) * 2);
        border-width: 2px;
        vertical-align: -0.125em;
      }
      .retry {
        display: block;
        min-height: 44px;
        margin: calc(var(--_space) * 1) auto calc(var(--_space) * -1.5);
        padding-inline: calc(var(--_space) * 4);
        color: inherit;
        font-weight: var(--_font-weight-strong);
        text-decoration: underline;
        text-underline-offset: 0.2em;
      }
      .quality {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 3px;
        background: var(--_hint-progress);
        transform-origin: 0 50%;
        transition: transform var(--_duration) linear;
      }
      .tools {
        position: absolute;
        left: calc(var(--_space) * 4 + var(--_safe-left));
        right: calc(var(--_space) * 4);
        bottom: calc(var(--_space) * 4);
        display: flex;
        align-items: center;
        gap: calc(var(--_space) * 3);
      }
      .tools span {
        flex: 1;
      }
      .tool {
        position: relative;
        display: grid;
        place-items: center;
        min-width: 44px;
        min-height: 44px;
        border-radius: 22px;
        background: var(--_bar-background);
        color: var(--_bar-text);
      }
      /* Keeps the button visible where the picture ends or is as dark. */
      .tool::before {
        content: '';
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        border: 1px solid;
        border-radius: inherit;
        opacity: 0.3;
        pointer-events: none;
      }
      .auto {
        padding-inline: calc(var(--_space) * 4);
        font-size: 0.9375em;
        font-weight: var(--_font-weight-control);
      }
      .tool[aria-pressed='true'] {
        background: var(--_hint-background);
        color: var(--_hint-text);
      }
      .choose:focus-within {
        outline: 3px solid var(--_focus);
        outline-offset: 2px;
      }
      select {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        opacity: 0;
        font-size: 16px;
        cursor: pointer;
      }
      .bar {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
        align-items: center;
        justify-items: center;
        gap: calc(var(--_space) * 2);
        padding: calc(var(--_space) * 4) calc(var(--_space) * 2);
        padding-bottom: calc(var(--_space) * 4 + var(--_safe-bottom));
        background: var(--_bar-background);
        color: var(--_bar-text);
      }
      .shutter {
        position: relative;
        width: calc(var(--_shutter-size) + 14px);
        height: calc(var(--_shutter-size) + 14px);
        border-radius: var(--_shutter-radius);
      }
      .button {
        position: absolute;
        top: 7px;
        left: 7px;
        width: var(--_shutter-size);
        height: var(--_shutter-size);
        border: 4px solid var(--_on-camera);
        border-radius: var(--_shutter-radius);
        background: var(--_shutter-color);
        transition: transform var(--_duration);
      }
      .shutter:active .button,
      .shutter[data-busy] .button {
        transform: scale(0.92);
      }
      .shutter[aria-disabled='true']:not([data-busy]) .button {
        opacity: 0.45;
      }
      .ring {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        fill: none;
        stroke: var(--_outline-color);
      }
      /* Gone at once: running back to nothing would look like a cancelled picture. */
      .shutter[data-taken] .ring {
        visibility: hidden;
      }
      .ring rect {
        width: calc(100% - 4px);
        height: calc(100% - 4px);
        rx: var(--_shutter-radius);
        stroke-width: 4px;
        stroke-dasharray: 100 200;
        transition: stroke-dashoffset var(--_duration) linear;
      }
      :host([data-wide]) {
        grid-template: minmax(0, 1fr) / minmax(0, 1fr) auto;
      }
      :host([data-wide]) .bar {
        grid-template: minmax(0, 1fr) auto minmax(0, 1fr) / 104px;
        padding: calc(var(--_space) * 3) calc(var(--_space) * 2);
        padding-right: calc(var(--_space) * 2 + var(--_safe-right));
      }
      :host([data-wide]) .hint {
        top: calc(var(--_space) * 3);
        width: fit-content;
        min-width: 180px;
        /* Beside an upright page instead of over it. */
        margin-inline: 0 auto;
      }
    `,
  ];
}
