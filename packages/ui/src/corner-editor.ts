import type { PageInfo, Point, Quad, Size } from '@syncrea/stillscan';
import {
  css,
  html,
  nothing,
  type PropertyDeclarations,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { StillscanElement } from './base-element';
import {
  CORNERS,
  moveCorner,
  placePicture,
  quadPoints,
  toBox,
  type Corner,
  type Placement,
} from './geometry';
import { ImageLoader } from './image-loader';
import { sharedStyles } from './styles';

/** Enough for the sharpest phone screens, and small enough to load at once. */
const PREVIEW_SIZE = 2000;

/** Room around the photo, so a finger reaches corners at its edge. In CSS pixels. */
const MARGIN = 26;

/** How much the magnifier enlarges what is on the screen. */
const MAGNIFICATION = 2.5;

/** Arrow key steps as shares of the photo's long side. */
const SMALL_STEP = 1 / 400;
const LARGE_STEP = 1 / 40;

/** Time without a movement before the position is spoken. */
const ANNOUNCE_DELAY = 350;

const ARROWS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

interface Drag {
  readonly corner: Corner;
  readonly pointerId: number;
  /** From the pointer to the corner, so the corner does not jump under the finger. */
  readonly offset: Point;
}

/**
 * The photo a page was taken from, with four movable corners and a magnifier.
 *
 * @csspart stage - The area with the photo.
 * @csspart handle - A corner.
 * @csspart magnifier - The magnifier.
 * @csspart apply - The main button.
 * @fires stillscan-corners-applied - The page was straightened again.
 * @fires stillscan-back - The person leaves without a change.
 * @fires stillscan-error - The photo did not load or the corners were refused.
 */
export class StillscanCornerEditor extends StillscanElement {
  static override properties: PropertyDeclarations = {
    pageId: { attribute: 'page-id' },
  };

  /** The page whose corners are corrected. */
  declare pageId?: string;

  #quad?: Quad;
  #drag?: Drag;
  /** The corner the magnifier shows. */
  #active?: Corner;
  #isBusy = false;
  #announceTimer?: ReturnType<typeof setTimeout>;
  readonly #images = new ImageLoader(
    () => this.requestUpdate(),
    this.reportError,
  );

  /** Moves the focus to the title. */
  override focus(options?: FocusOptions): void {
    this.renderRoot.querySelector<HTMLElement>('h2')?.focus(options);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.#announceTimer);
    this.#images.keepOnly([]);
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    if (changed.has('pageId') || changed.has('scanner')) {
      this.#quad = undefined;
      this.#active = undefined;
      this.#drag = undefined;
    }
    this.#quad ??= this.#page()?.quad;
  }

  /** Also called once after the first drawing, when the stage has a size. */
  protected override onResize(): void {
    this.requestUpdate();
  }

  protected override render(): TemplateResult {
    const { cornerEditor, common } = this.texts;
    const page = this.#page();
    return html`
      <div class="frame">
        <div class="top">
          <button class="quiet" @click=${() => this.emit('stillscan-back')}>
            ${common.back}
          </button>
          <h2 tabindex="-1">${cornerEditor.title}</h2>
          <span class="balance" aria-hidden="true">${common.back}</span>
        </div>
        <div class="stage" part="stage">
          ${page && this.#quad ? this.#editor(page, this.#quad) : nothing}
        </div>
        <div class="controls">
          <button
            class="main"
            part="apply"
            ?disabled=${!page || this.#isBusy}
            @click=${this.#apply}
          >
            ${cornerEditor.apply}
          </button>
        </div>
      </div>
      ${this.liveRegion()}
    `;
  }

  #page(): PageInfo | undefined {
    return this.scanner?.snapshot.pages.find(({ id }) => id === this.pageId);
  }

  #box(): Size {
    const stage = this.renderRoot?.querySelector('.stage');
    return { width: stage?.clientWidth ?? 0, height: stage?.clientHeight ?? 0 };
  }

  #placement(picture: Size): Placement {
    const box = this.#box();
    const inner = {
      width: Math.max(1, box.width - 2 * MARGIN),
      height: Math.max(1, box.height - 2 * MARGIN),
    };
    const { scale, x, y } = placePicture(picture, inner, 'contain');
    return { scale, x: x + MARGIN, y: y + MARGIN };
  }

  #editor(page: PageInfo, quad: Quad): TemplateResult {
    const { corners, cornerEditor } = this.texts;
    const { id, sourceSize } = page;
    const url = this.#images.get(id, sourceSize, () =>
      this.track((scanner) =>
        scanner.exportSource(id, { maxLongSide: PREVIEW_SIZE }),
      ),
    );
    const placement = this.#placement(sourceSize);
    const points = quadPoints(quad).map((point) => toBox(point, placement));
    const outline = points.map(({ x, y }) => `${x},${y}`).join(' ');
    const { scale, x, y } = placement;
    const photoStyle = `left:${x}px;top:${y}px;width:${sourceSize.width * scale}px;height:${sourceSize.height * scale}px`;
    return html`
      ${
        url
          ? html`<img
              class="photo"
              src=${url}
              alt=${cornerEditor.photo}
              draggable="false"
              style=${photoStyle}
            />`
          : html`<div class="waiting"><div class="spinner"></div></div>`
      }
      <svg class="outline" aria-hidden="true">
        <polygon points=${outline} />
      </svg>
      <p class="spoken" id="help">${cornerEditor.help}</p>
      <div
        role="application"
        aria-label=${cornerEditor.title}
        aria-describedby="help"
      >
        ${CORNERS.map(
          (corner, i) =>
            html`<button
              class="handle"
              part="handle"
              data-corner=${corner}
              aria-label=${corners[corner]}
              aria-describedby="help"
              style="transform:translate(${points[i].x}px,${points[i].y}px)"
              @keydown=${this.#onKeyDown}
              @blur=${this.#hideMagnifier}
              @pointerdown=${this.#onPointerDown}
              @pointermove=${this.#onPointerMove}
              @pointerup=${this.#onPointerEnd}
              @pointercancel=${this.#onPointerEnd}
            ></button>`,
        )}
      </div>
      ${
        this.#active && url
          ? this.#magnifier(url, points, this.#active, placement, sourceSize)
          : nothing
      }
    `;
  }

  #magnifier(
    url: string,
    points: readonly Point[],
    corner: Corner,
    { scale, x, y }: Placement,
    size: Size,
  ): TemplateResult {
    const at = points[CORNERS.indexOf(corner)];
    const enlarge = (point: Point): string =>
      `calc(50% + ${(point.x - at.x) * MAGNIFICATION}px)`;
    const enlargeY = (point: Point): string =>
      `calc(50% + ${(point.y - at.y) * MAGNIFICATION}px)`;
    // Across from the finger, never under it.
    const side = at.x > this.#box().width / 2 ? 'left' : 'right';
    return html`<div
      class="magnifier ${side}"
      part="magnifier"
      aria-hidden="true"
    >
      <img
        src=${url}
        alt=""
        style="left:${enlarge({ x, y })};top:${enlargeY({ x, y })};width:${size.width * scale * MAGNIFICATION}px;height:${size.height * scale * MAGNIFICATION}px"
      />
      <svg>
        <path class="cross" d="M-11 0H11M0 -11V11" />
      </svg>
    </div>`;
  }

  #move(corner: Corner, to: Point, page: PageInfo): void {
    if (!this.#quad) {
      return;
    }
    this.#quad = moveCorner(this.#quad, corner, to, page.sourceSize);
    this.#active = corner;
    this.requestUpdate();
    clearTimeout(this.#announceTimer);
    this.#announceTimer = setTimeout(() => {
      const at = this.#quad?.[corner];
      if (at) {
        const { corners, cornerEditor } = this.texts;
        const { width, height } = page.sourceSize;
        this.announce(
          cornerEditor.position(
            corners[corner],
            Math.round((at.x / width) * 100),
            Math.round((at.y / height) * 100),
          ),
        );
      }
    }, ANNOUNCE_DELAY);
  }

  readonly #onKeyDown = (event: KeyboardEvent): void => {
    const direction = ARROWS[event.key];
    const page = this.#page();
    const corner = this.#cornerOf(event);
    if (!direction || !page || !this.#quad) {
      return;
    }
    event.preventDefault();
    const { width, height } = page.sourceSize;
    const step =
      Math.max(width, height) * (event.shiftKey ? LARGE_STEP : SMALL_STEP);
    const from = this.#quad[corner];
    this.#move(
      corner,
      { x: from.x + direction.x * step, y: from.y + direction.y * step },
      page,
    );
  };

  readonly #onPointerDown = (event: PointerEvent): void => {
    const page = this.#page();
    if (!page || !this.#quad || this.#drag || event.button !== 0) {
      return;
    }
    const corner = this.#cornerOf(event);
    const at = toBox(this.#quad[corner], this.#placement(page.sourceSize));
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.#drag = {
      corner,
      pointerId: event.pointerId,
      offset: { x: at.x - event.clientX, y: at.y - event.clientY },
    };
    this.#active = corner;
    this.requestUpdate();
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    const page = this.#page();
    if (!page || this.#drag?.pointerId !== event.pointerId) {
      return;
    }
    const { corner, offset } = this.#drag;
    const { scale, x, y } = this.#placement(page.sourceSize);
    this.#move(
      corner,
      {
        x: (event.clientX + offset.x - x) / scale,
        y: (event.clientY + offset.y - y) / scale,
      },
      page,
    );
  };

  readonly #onPointerEnd = (event: PointerEvent): void => {
    if (this.#drag?.pointerId === event.pointerId) {
      this.#drag = undefined;
      this.#hideMagnifier();
    }
  };

  readonly #hideMagnifier = (): void => {
    this.#active = undefined;
    this.requestUpdate();
  };

  #cornerOf(event: Event): Corner {
    return (event.currentTarget as HTMLElement).dataset['corner'] as Corner;
  }

  readonly #apply = async (): Promise<void> => {
    const page = this.#page();
    const quad = this.#quad;
    if (!page || !quad || this.#isBusy) {
      return;
    }
    this.#isBusy = true;
    this.requestUpdate();
    const result = await this.track((scanner) =>
      scanner.setCorners(page.id, quad),
    );
    this.#isBusy = false;
    this.requestUpdate();
    if (result.success) {
      this.emit('stillscan-corners-applied', { pageId: page.id });
    } else {
      this.reportError(result.error);
    }
  };

  static override styles = [
    ...sharedStyles,
    css`
      .balance {
        visibility: hidden;
        padding: calc(var(--_space) * 2);
      }
      h2 {
        text-align: center;
      }
      .stage {
        overflow: hidden;
        background: var(--_camera-surface);
        color: var(--_on-camera);
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
      }
      .photo {
        position: absolute;
        -webkit-touch-callout: none;
      }
      .waiting {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        display: grid;
        place-items: center;
      }
      .outline {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        fill: none;
        stroke: var(--_outline-color);
        stroke-width: var(--_outline-width);
        stroke-linejoin: round;
        pointer-events: none;
      }
      .handle {
        position: absolute;
        top: -22px;
        left: -22px;
        width: 44px;
        height: 44px;
        display: grid;
        place-items: center;
        touch-action: none;
        cursor: grab;
      }
      .handle::before {
        content: '';
        width: var(--_handle-size);
        height: var(--_handle-size);
        border: var(--_outline-width) solid var(--_outline-color);
        border-radius: 50%;
        background: var(--_handle-color);
      }
      .handle:focus-visible {
        outline-color: var(--_on-camera);
        outline-offset: -6px;
        border-radius: 50%;
      }
      .magnifier {
        position: absolute;
        top: calc(var(--_space) * 3);
        width: var(--_magnifier-size);
        height: var(--_magnifier-size);
        overflow: hidden;
        border: 3px solid var(--_on-camera);
        border-radius: 50%;
        background: var(--_camera-surface);
        box-shadow: var(--_shadow);
        pointer-events: none;
      }
      .magnifier.left {
        left: calc(var(--_space) * 3 + var(--_safe-left));
      }
      .magnifier.right {
        right: calc(var(--_space) * 3);
      }
      .magnifier img {
        position: absolute;
        max-width: none;
      }
      .magnifier svg {
        position: absolute;
        top: 50%;
        left: 50%;
        overflow: visible;
        width: 1px;
        height: 1px;
      }
      .cross {
        stroke: var(--_outline-color);
        stroke-width: 2.5px;
      }
    `,
  ];
}
