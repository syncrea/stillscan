import {
  ENHANCEMENT_PRESETS,
  type EnhancementPreset,
  type PageInfo,
} from '@syncrea/stillscan';
import {
  css,
  html,
  nothing,
  type PropertyDeclarations,
  type TemplateResult,
} from 'lit';
import { StillscanElement } from './base-element';
import { rotateIcon } from './icons';
import { ImageLoader } from './image-loader';
import {
  rotateFurther,
  rotationUnderWay,
  type RotationUnderWay,
} from './rotation';
import { sharedStyles } from './styles';

const PREVIEW_SIZE = 2000;

/**
 * One page to check: pick a look, rotate it, correct the corners, retake it,
 * or keep it.
 *
 * @csspart rotate - The button that rotates the page.
 * @csspart image - The page.
 * @csspart looks - The choice of looks.
 * @csspart keep - The main button.
 * @fires stillscan-keep - The page is fine.
 * @fires stillscan-retake - The person wants to take it again.
 * @fires stillscan-edit-corners - The person wants to correct the corners.
 * @fires stillscan-error - The page did not load, or the look or the rotation failed.
 */
export class StillscanReview extends StillscanElement {
  static override properties: PropertyDeclarations = {
    pageId: { attribute: 'page-id' },
  };

  /** The page to check. */
  declare pageId?: string;

  /** The look that is being applied. */
  #pendingLook?: EnhancementPreset;
  /** The rotation that brings the main button back when it ends. */
  #awaitedRotation?: RotationUnderWay;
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
    this.#images.keepOnly([]);
  }

  protected override render(): TemplateResult | typeof nothing {
    const { scanner, pageId } = this;
    const index =
      scanner?.snapshot.pages.findIndex(({ id }) => id === pageId) ?? -1;
    const page = scanner?.snapshot.pages[index];
    if (!scanner || !page) {
      return nothing;
    }
    const { review } = this.texts;
    this.#images.keepOnly([page.id]);
    const url = this.#images.get(page.id, page, () =>
      this.track(() =>
        scanner.exportPage(page.id, { maxLongSide: PREVIEW_SIZE }),
      ),
    );
    const detail = { pageId: page.id };
    const rotation = rotationUnderWay(scanner, page.id);
    void this.#awaitRotation(rotation);
    const isBusy = this.#pendingLook !== undefined || rotation !== undefined;
    return html`
      <div class="frame">
        <div class="top">
          <button
            class="quiet"
            @click=${() => this.emit('stillscan-retake', detail)}
          >
            ${review.retake}
          </button>
          <h2 class="spoken" tabindex="-1">${review.title(index + 1)}</h2>
          <button
            class="quiet rotate"
            part="rotate"
            aria-label=${review.rotate}
            @click=${() => this.#rotate(page.id)}
          >
            ${rotateIcon}
          </button>
          <button
            class="quiet"
            @click=${() => this.emit('stillscan-edit-corners', detail)}
          >
            ${review.corners}
          </button>
        </div>
        <div class="stage">
          ${
            url
              ? html`<img
                  part="image"
                  src=${url}
                  alt=${review.image(index + 1)}
                />`
              : html`<div class="spinner"></div>`
          }
        </div>
        <div class="controls">
          ${
            page.isDetected
              ? nothing
              : html`<p class="note">${review.notDetected}</p>`
          }
          ${
            page.source.type === 'camera' && page.source.capture.isLikelyBlurred
              ? html`<p class="note">${review.blurred}</p>`
              : nothing
          }
          ${this.#looks(page)}
          <button
            class="main"
            part="keep"
            ?disabled=${isBusy}
            @click=${() => this.#keep(page.id)}
          >
            ${review.keep}
          </button>
        </div>
      </div>
      ${this.liveRegion()}
    `;
  }

  #looks(page: PageInfo): TemplateResult {
    const { looks, review } = this.texts;
    const current =
      this.#pendingLook ??
      ('preset' in page.enhancement ? page.enhancement.preset : undefined);
    return html`<div
      class="looks"
      part="looks"
      role="radiogroup"
      aria-label=${review.looks}
    >
      ${ENHANCEMENT_PRESETS.map(
        (preset) =>
          html`<label>
            <input
              type="radio"
              name="look"
              .checked=${preset === current}
              @change=${() => this.#applyLook(page.id, preset)}
            />
            <span>${looks[preset]}</span>
          </label>`,
      )}
    </div>`;
  }

  async #applyLook(pageId: string, preset: EnhancementPreset): Promise<void> {
    this.#pendingLook = preset;
    this.requestUpdate();
    const result = await this.track((scanner) =>
      scanner.setEnhancement(pageId, { preset }),
    );
    if (this.#pendingLook !== preset) {
      // Another look was picked meanwhile.
      return;
    }
    this.#pendingLook = undefined;
    this.requestUpdate();
    if (!result.success) {
      this.reportError(result.error);
    }
  }

  async #rotate(pageId: string): Promise<void> {
    const { scanner } = this;
    const rotating = this.track((current) => rotateFurther(current, pageId));
    this.requestUpdate();
    const result = await rotating;
    if (result?.success) {
      if (this.scanner === scanner && this.pageId === pageId) {
        this.announce(this.texts.review.rotated(result.value.rotation));
      }
    } else if (
      result &&
      // Nobody waits for a page that was removed meanwhile.
      scanner?.snapshot.pages.some(({ id }) => id === pageId)
    ) {
      this.reportError(result.error);
    }
  }

  /** Draws again when the rotation ends, also one that an earlier review started. */
  async #awaitRotation(rotation?: RotationUnderWay): Promise<void> {
    if (rotation && rotation !== this.#awaitedRotation) {
      this.#awaitedRotation = rotation;
      await rotation.ended;
      this.requestUpdate();
    }
  }

  #keep(pageId: string): void {
    // The button may not be drawn as disabled yet.
    if (!this.scanner || !rotationUnderWay(this.scanner, pageId)) {
      this.emit('stillscan-keep', { pageId });
    }
  }

  static override styles = [
    ...sharedStyles,
    css`
      /* A second row when the words are long or enlarged. */
      .top {
        flex-wrap: wrap;
        column-gap: 0;
      }
      .rotate {
        display: grid;
        flex: none;
        place-items: center;
      }
      .stage {
        display: grid;
        place-items: center;
        padding: calc(var(--_space) * 2) calc(var(--_space) * 7)
          calc(var(--_space) * 4);
      }
      .stage img {
        position: absolute;
        top: calc(var(--_space) * 2);
        bottom: calc(var(--_space) * 4);
        left: 0;
        right: 0;
        margin: auto;
        max-width: calc(100% - var(--_space) * 14);
        max-height: calc(100% - var(--_space) * 6);
        border-radius: var(--_page-radius);
        box-shadow: var(--_shadow);
      }
      .note {
        color: var(--_text-soft);
        font-size: 0.9375em;
        text-align: center;
      }
      .looks {
        display: flex;
        flex-wrap: wrap;
        border: 1px solid var(--_line);
        border-radius: var(--_radius);
        font-size: 0.9375em;
        text-align: center;
      }
      label {
        position: relative;
        display: grid;
        /* Four alike in a row, or two rows when the text is enlarged. */
        flex: 1 1 22%;
        min-width: max-content;
        min-height: 44px;
        cursor: pointer;
      }
      input {
        position: absolute;
        opacity: 0;
        width: 100%;
        height: 100%;
        margin: 0;
        cursor: pointer;
      }
      label span {
        display: grid;
        place-items: center;
        padding: calc(var(--_space) * 1) calc(var(--_space) * 0.5);
        border-radius: calc(var(--_radius) - 1px);
        transition: background-color var(--_duration);
      }
      input:checked + span {
        background: var(--_segment-background);
        color: var(--_segment-text);
        font-weight: var(--_font-weight-control);
      }
      input:focus-visible + span {
        outline: 3px solid var(--_brand-text);
        outline-offset: 2px;
      }
      :host([data-wide]) .stage img {
        top: calc(var(--_space) * 5);
        bottom: calc(var(--_space) * 5);
        max-height: calc(100% - var(--_space) * 10);
      }
    `,
  ];
}
