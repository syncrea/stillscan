import type {
  PageOutline,
  Quad,
  Result,
  ScannerCamera,
  ScannerSnapshot,
  Size,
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
import {
  approachQuad,
  chooseFit,
  largestStep,
  mapQuad,
  placePicture,
  quadPoints,
  toBox,
} from './geometry';
import { createHintAnnouncer } from './hint-announcer';
import { cameraIcon, lightIcon } from './icons';
import { sharedStyles } from './styles';

/**
 * Time after which about two thirds of a movement are drawn. The corners come
 * some six times a second, so this turns the steps into a glide.
 */
const GLIDE_TIME = 90;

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
 * scanner; the new page shows up in the scanner's snapshot.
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
    replacePageId: { attribute: false },
  };

  /** Keeps the camera on but captures and announces nothing, for example under another screen. */
  declare isPaused: boolean;
  /** The next picture by hand takes the place of this page. */
  declare replacePageId?: string;

  #cameras: readonly ScannerCamera[] = [];
  #deviceId?: string;
  #isLightOn = false;
  #wasAutoOn?: boolean;
  #shown?: PageOutline;
  #lastFrame = 0;
  #animation?: number;
  readonly #announcer = createHintAnnouncer((text) => this.announce(text));

  constructor() {
    super();
    this.isPaused = false;
  }

  /** Asks for the camera and shows it. Also restarts it, for example with another camera. */
  async start(deviceId = this.#deviceId): Promise<Result<unknown>> {
    await this.updateComplete;
    const video = this.renderRoot.querySelector('video');
    if (!video) {
      throw new Error('Add the viewfinder to the page before starting it.');
    }
    this.#isLightOn = false;
    this.#deviceId = deviceId;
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
    this.#stopDrawing();
    this.#resumeAuto();
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (changed.has('isPaused')) {
      if (this.isPaused) {
        this.#pauseAuto();
      } else {
        this.#resumeAuto();
      }
    }
  }

  protected override updated(): void {
    this.#announcer.update(this.isPaused ? undefined : this.#hint());
    this.#draw();
  }

  protected override onResize(): void {
    this.requestUpdate();
  }

  protected override render(): TemplateResult {
    const { snapshot } = this.scanner ?? {};
    const isCapturing = snapshot?.status === 'capturing';
    const isOn = snapshot?.status === 'running' || isCapturing;
    const hint = this.#hint();
    return html`
      <div class="view">
        <video
          part="video"
          class=${this.#fit()}
          playsinline
          muted
          aria-hidden="true"
          tabindex="-1"
          @resize=${() => this.requestUpdate()}
        ></video>
        <svg class="outline" aria-hidden="true">
          ${SHAKES.map(() => svg`<polygon class="shake"/>`)}
          <polygon class="page" />
          ${[0, 1, 2, 3].map(() => svg`<circle/>`)}
        </svg>
        ${
          hint
            ? html`<div class="hint" part="hint">
                <span aria-hidden="true">${hint}</span>
                <span
                  class="quality"
                  style="transform:scaleX(${isOn ? (snapshot?.pictureProgress ?? 0) : 0})"
                ></span>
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
          aria-disabled=${String(!isOn || isCapturing)}
          ?data-busy=${isCapturing}
          @click=${this.#capture}
        >
          <svg class="ring" aria-hidden="true">
            <rect
              x="2"
              y="2"
              pathLength="100"
              style="stroke-dashoffset:${100 - 100 * (isCapturing ? 1 : (snapshot?.autoCapture.progress ?? 0))}"
            />
          </svg>
          <span class="button"></span>
        </button>
        <div><slot name="end"></slot></div>
      </div>
      ${this.liveRegion()}
    `;
  }

  #tools({ autoCapture }: ScannerSnapshot): TemplateResult {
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
        this.scanner?.hasTorch
          ? html`<button
              class="tool"
              part="tool"
              aria-label=${light}
              aria-pressed=${String(this.#isLightOn)}
              @click=${this.#toggleLight}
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
                <option value="" ?selected=${!this.#deviceId} disabled hidden>
                  ${chooseCamera}
                </option>
                ${this.#cameras.map(
                  ({ deviceId, label }, i) =>
                    html`<option
                      value=${deviceId}
                      ?selected=${deviceId === this.#deviceId}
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
      return camera.capturing;
    }
    const { hint, autoCapture } = snapshot;
    const isFine = hint === 'ready' || hint === 'hold-still';
    if (isFine && autoCapture.isEnabled && autoCapture.isWaitingForChange) {
      return this.replacePageId === undefined ? camera.nextPage : camera.retake;
    }
    if (hint === 'ready' && !autoCapture.isEnabled) {
      return camera.readyToTap;
    }
    return hint && hints[hint];
  }

  #pauseAuto(): void {
    if (this.scanner && this.#wasAutoOn === undefined) {
      this.#wasAutoOn = this.scanner.snapshot.autoCapture.isEnabled;
      this.scanner.setAutoCapture(false);
    }
  }

  #resumeAuto(): void {
    if (this.#wasAutoOn !== undefined) {
      this.scanner?.setAutoCapture(this.#wasAutoOn);
      this.#wasAutoOn = undefined;
    }
  }

  readonly #capture = async (): Promise<void> => {
    if (this.scanner?.snapshot.status !== 'running') {
      return;
    }
    const { replacePageId } = this;
    const result = await this.track((scanner) =>
      scanner.capture(replacePageId === undefined ? {} : { replacePageId }),
    );
    if (!result.success) {
      this.reportError(result.error);
    }
  };

  readonly #toggleLight = async (): Promise<void> => {
    const result = await this.track((scanner) =>
      scanner.setTorch(!this.#isLightOn),
    );
    if (result.success) {
      this.#isLightOn = result.value;
      this.requestUpdate();
    }
  };

  readonly #chooseCamera = (event: Event): void => {
    void this.start((event.target as HTMLSelectElement).value);
  };

  // --- the outline ----------------------------------------------------------

  #pictureSize(): Size | undefined {
    const outline = this.scanner?.snapshot.outline ?? this.#shown;
    const video = this.renderRoot?.querySelector('video');
    return (
      outline?.pictureSize ??
      (video?.videoWidth
        ? { width: video.videoWidth, height: video.videoHeight }
        : undefined)
    );
  }

  #box(): Size {
    const view = this.renderRoot?.querySelector('.view');
    return { width: view?.clientWidth ?? 0, height: view?.clientHeight ?? 0 };
  }

  #fit(): 'cover' | 'contain' {
    const picture = this.#pictureSize();
    return picture ? chooseFit(picture, this.#box()) : 'cover';
  }

  #stopDrawing(): void {
    if (this.#animation !== undefined) {
      cancelAnimationFrame(this.#animation);
      this.#animation = undefined;
    }
  }

  /** Draws the outline, and keeps going until it has caught up with the page. */
  #draw(): void {
    const outline = this.isPaused ? undefined : this.scanner?.snapshot.outline;
    this.renderRoot
      .querySelector('.outline')
      ?.classList.toggle('is-visible', outline !== undefined);
    if (!outline) {
      this.#stopDrawing();
      this.#shown = undefined;
      return;
    }
    // A page that just came into view appears in place instead of flying in.
    this.#shown ??= outline;
    if (this.#animation === undefined) {
      this.#lastFrame = performance.now();
      this.#drawFrame(this.#lastFrame);
    }
  }

  readonly #drawFrame = (time: number): void => {
    this.#animation = undefined;
    const target = this.scanner?.snapshot.outline;
    if (!target || !this.#shown) {
      return;
    }
    const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const elapsed = Math.max(0, time - this.#lastFrame);
    this.#lastFrame = time;
    const share = isStill ? 1 : 1 - Math.exp(-elapsed / GLIDE_TIME);
    const quad = approachQuad(this.#shown.quad, target.quad, share);
    this.#shown = { quad, pictureSize: target.pictureSize };
    const placement = placePicture(
      target.pictureSize,
      this.#box(),
      this.#fit(),
    );
    this.#paint(
      mapQuad(quad, (point) => toBox(point, placement)),
      isStill,
    );
    // Half a pixel on the screen is not worth another frame.
    if (largestStep(quad, target.quad) * placement.scale > 0.5) {
      this.#animation = requestAnimationFrame(this.#drawFrame);
    }
  };

  #paint(quad: Quad, isStill: boolean): void {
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
      .outline {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
      }
      video {
        object-fit: cover;
      }
      video.contain {
        object-fit: contain;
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
