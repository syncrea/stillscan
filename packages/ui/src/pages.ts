import type { PageInfo } from '@syncrea/stillscan';
import { css, html, nothing, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { StillscanElement } from './base-element';
import type { PageDetail } from './events';
import { moreIcon } from './icons';
import { ImageLoader } from './image-loader';
import { sharedStyles } from './styles';

const THUMBNAIL_SIZE = 600;

/** A finger has to rest this long before it lifts a page, because it could also start to scroll. */
const LONG_PRESS = 300;

/** A mouse lifts a page after this distance; a finger that moves this far scrolls instead. In CSS pixels. */
const MOVE_THRESHOLD = 8;

interface Drag {
  readonly pageId: string;
  readonly pointerId: number;
  readonly start: { readonly x: number; readonly y: number };
  readonly isLifted: boolean;
  readonly shift: { readonly x: number; readonly y: number };
  /** Where the page would land. */
  readonly toIndex?: number;
}

/**
 * All pages, to reorder, delete and open them, or to add another one.
 *
 * Pages move by dragging, after a long press on a touch screen, and through
 * the menu of each page.
 *
 * @csspart page - A page with its caption.
 * @csspart image - The picture of a page.
 * @csspart menu - The open menu of a page.
 * @csspart add - The tile that adds a page.
 * @csspart done - The main button.
 * @fires stillscan-open-page - The person wants to look at a page again.
 * @fires stillscan-add-page - The person wants to scan another page.
 * @fires stillscan-done - All pages are there.
 * @fires stillscan-cancel - The person wants to leave.
 * @fires stillscan-error - A picture did not load.
 */
export class StillscanPages extends StillscanElement {
  #openMenu?: string;
  #drag?: Drag;
  #pressTimer?: ReturnType<typeof setTimeout>;
  /** The click that ends a drag must not open the page. */
  #ignoreClick = false;
  readonly #images = new ImageLoader(
    () => this.requestUpdate(),
    this.reportError,
  );

  constructor() {
    super();
    this.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.#openMenu) {
        event.stopPropagation();
        // Would also close a dialog the app put the element into.
        event.preventDefault();
        const pageId = this.#openMenu;
        this.#toggleMenu(undefined);
        this.#focusIn(pageId, '.more');
      }
    });
    // Not passive: once a page is lifted, the list must not scroll away under it.
    this.addEventListener(
      'touchmove',
      (event) => {
        if (this.#drag?.isLifted) {
          event.preventDefault();
        }
      },
      { passive: false },
    );
  }

  /** Moves the focus to the title. */
  override focus(options?: FocusOptions): void {
    this.renderRoot.querySelector<HTMLElement>('h2')?.focus(options);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.#pressTimer);
    this.#drag = undefined;
    this.#openMenu = undefined;
    this.#images.keepOnly([]);
  }

  protected override render(): TemplateResult {
    const pages = this.scanner?.snapshot.pages ?? [];
    const { pages: texts, common } = this.texts;
    this.#images.keepOnly(pages.map(({ id }) => id));
    return html`
      <div class="screen">
        <div class="top">
          <h2 tabindex="-1">${texts.title(pages.length)}</h2>
          <button class="quiet" @click=${() => this.emit('stillscan-cancel')}>
            ${common.cancel}
          </button>
        </div>
        <ul>
          ${repeat(
            pages,
            ({ id }) => id,
            (page, index) => this.#page(page, index, pages.length),
          )}
          <li>
            <button
              class="add"
              part="add"
              @click=${() => this.emit('stillscan-add-page')}
            >
              ${texts.add}
            </button>
          </li>
        </ul>
        <div class="controls">
          <button
            class="main"
            part="done"
            ?disabled=${pages.length === 0}
            @click=${() => this.emit('stillscan-done')}
          >
            ${texts.done}
          </button>
        </div>
      </div>
      ${this.liveRegion()}
    `;
  }

  #page(page: PageInfo, index: number, count: number): TemplateResult {
    const { pages: texts } = this.texts;
    const { id } = page;
    const url = this.#images.get(id, page, () =>
      this.track((scanner) =>
        scanner.exportPage(id, { maxLongSide: THUMBNAIL_SIZE }),
      ),
    );
    const drag = this.#drag?.isLifted ? this.#drag : undefined;
    const shift = drag?.pageId === id ? drag.shift : undefined;
    const isLifted = shift !== undefined;
    const isTarget = !isLifted && drag?.toIndex === index;
    const isMenuOpen = this.#openMenu === id;
    return html`<li
      part="page"
      data-page=${id}
      ?data-lifted=${isLifted}
      ?data-target=${isTarget}
      style=${shift ? `transform:translate(${shift.x}px,${shift.y}px)` : ''}
      @focusout=${this.#onFocusOut}
    >
      <button
        class="open"
        aria-label=${texts.open(index + 1)}
        @click=${() => this.#open({ pageId: id })}
        @contextmenu=${(event: Event) => event.preventDefault()}
        @pointerdown=${(event: PointerEvent) => this.#onPointerDown(event, id)}
        @pointermove=${this.#onPointerMove}
        @pointerup=${this.#onPointerUp}
        @pointercancel=${this.#cancelDrag}
      >
        ${
          url
            ? html`<img part="image" src=${url} alt="" draggable="false" />`
            : html`<span class="spinner"></span>`
        }
      </button>
      <div class="caption">
        <span>${texts.page(index + 1)}</span>
        <button
          class="more"
          aria-label=${texts.actions(index + 1)}
          aria-expanded=${String(isMenuOpen)}
          @click=${() => this.#toggleMenu(isMenuOpen ? undefined : id)}
        >
          ${moreIcon}
        </button>
      </div>
      ${
        isMenuOpen
          ? html`<div class="menu" part="menu">
              <button
                class="earlier"
                ?disabled=${index === 0}
                @click=${() => this.#move(id, index - 1, '.earlier')}
              >
                ${texts.moveEarlier}
              </button>
              <button
                class="later"
                ?disabled=${index === count - 1}
                @click=${() => this.#move(id, index + 1, '.later')}
              >
                ${texts.moveLater}
              </button>
              <button class="remove" @click=${() => this.#remove(id, index)}>
                ${texts.remove}
              </button>
            </div>`
          : nothing
      }
    </li>`;
  }

  #open(detail: PageDetail): void {
    if (this.#ignoreClick) {
      this.#ignoreClick = false;
      return;
    }
    this.emit('stillscan-open-page', detail);
  }

  #toggleMenu(pageId: string | undefined): void {
    this.#openMenu = pageId;
    this.requestUpdate();
  }

  readonly #onFocusOut = (event: FocusEvent): void => {
    const card = event.currentTarget as HTMLElement;
    // Without a new focus the menu stays: moving a page takes the focus away for a moment.
    if (
      event.relatedTarget instanceof Node &&
      !card.contains(event.relatedTarget) &&
      card.dataset['page'] === this.#openMenu
    ) {
      this.#toggleMenu(undefined);
    }
  };

  /** Focuses a button of a page after the next drawing, or the page's menu button if that one is disabled. */
  #focusIn(pageId: string, selector: string): void {
    void this.updateComplete.then(() => {
      const card = [
        ...this.renderRoot.querySelectorAll<HTMLElement>('li'),
      ].find((item) => item.dataset['page'] === pageId);
      const button = card?.querySelector<HTMLButtonElement>(selector);
      (button && !button.disabled
        ? button
        : card?.querySelector<HTMLButtonElement>('.more')
      )?.focus();
    });
  }

  #move(pageId: string, toIndex: number, focusSelector?: string): void {
    this.scanner?.movePage(pageId, toIndex);
    const count = this.scanner?.snapshot.pages.length ?? 0;
    this.announce(this.texts.pages.moved(toIndex + 1, count));
    if (focusSelector) {
      this.#focusIn(pageId, focusSelector);
    }
  }

  #remove(pageId: string, index: number): void {
    this.scanner?.removePage(pageId);
    this.#openMenu = undefined;
    const pages = this.scanner?.snapshot.pages ?? [];
    this.announce(this.texts.pages.removed(pages.length));
    const next = pages[Math.min(index, pages.length - 1)];
    if (next) {
      this.#focusIn(next.id, '.open');
    } else {
      void this.updateComplete.then(() =>
        this.renderRoot.querySelector<HTMLElement>('.add')?.focus(),
      );
    }
  }

  // --- dragging -------------------------------------------------------------

  #onPointerDown(event: PointerEvent, pageId: string): void {
    this.#ignoreClick = false;
    if (event.button !== 0 || this.#drag) {
      return;
    }
    const button = event.currentTarget as HTMLElement;
    const { pointerId, clientX: x, clientY: y } = event;
    this.#drag = {
      pageId,
      pointerId,
      start: { x, y },
      isLifted: false,
      shift: { x: 0, y: 0 },
    };
    if (event.pointerType !== 'mouse') {
      this.#pressTimer = setTimeout(
        () => this.#lift(button, pointerId),
        LONG_PRESS,
      );
    }
  }

  #lift(button: HTMLElement, pointerId: number): void {
    if (this.#drag) {
      button.setPointerCapture(pointerId);
      this.#drag = { ...this.#drag, isLifted: true };
      this.#openMenu = undefined;
      this.requestUpdate();
    }
  }

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (this.#drag?.pointerId !== event.pointerId) {
      return;
    }
    const { start } = this.#drag;
    const shift = { x: event.clientX - start.x, y: event.clientY - start.y };
    if (!this.#drag.isLifted) {
      if (Math.hypot(shift.x, shift.y) < MOVE_THRESHOLD) {
        return;
      }
      if (event.pointerType !== 'mouse') {
        this.#cancelDrag();
        return;
      }
      this.#lift(event.currentTarget as HTMLElement, event.pointerId);
    }
    this.#drag = {
      ...this.#drag,
      isLifted: true,
      shift,
      toIndex: this.#indexAt(event.clientX, event.clientY),
    };
    this.requestUpdate();
  };

  /** The page under the pointer, not counting the lifted one. */
  #indexAt(x: number, y: number): number | undefined {
    const cards = [
      ...this.renderRoot.querySelectorAll<HTMLElement>('li[data-page]'),
    ];
    const index = cards.findIndex((card) => {
      const { left, right, top, bottom } = card.getBoundingClientRect();
      return (
        card.dataset['page'] !== this.#drag?.pageId &&
        x >= left &&
        x <= right &&
        y >= top &&
        y <= bottom
      );
    });
    return index < 0 ? undefined : index;
  }

  readonly #onPointerUp = (): void => {
    const drag = this.#drag;
    this.#cancelDrag();
    if (drag?.isLifted) {
      this.#ignoreClick = true;
      // Some browsers send no click after a drag.
      setTimeout(() => (this.#ignoreClick = false));
      if (drag.toIndex !== undefined) {
        this.#move(drag.pageId, drag.toIndex);
      }
    }
  };

  readonly #cancelDrag = (): void => {
    clearTimeout(this.#pressTimer);
    this.#drag = undefined;
    this.requestUpdate();
  };

  static override styles = [
    ...sharedStyles,
    css`
      .screen {
        display: grid;
        height: 100%;
        grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
      }
      .top {
        padding-inline-start: calc(var(--_space) * 4.5 + var(--_safe-left));
        padding-inline-end: calc(var(--_space) * 2.5 + var(--_safe-right));
      }
      .controls {
        padding-inline: calc(var(--_space) * 4.5 + var(--_safe-left))
          calc(var(--_space) * 4.5 + var(--_safe-right));
      }
      ul {
        display: grid;
        grid-template-columns: repeat(
          auto-fill,
          minmax(max(var(--_page-width), 38%), 1fr)
        );
        align-content: start;
        gap: calc(var(--_space) * 3) calc(var(--_space) * 5);
        margin: 0;
        padding: calc(var(--_space) * 2)
          calc(var(--_space) * 4.5 + var(--_safe-right)) calc(var(--_space) * 4)
          calc(var(--_space) * 4.5 + var(--_safe-left));
        overflow: auto;
        list-style: none;
      }
      li {
        position: relative;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        align-content: start;
      }
      .open,
      .add {
        display: grid;
        place-items: center;
        width: 100%;
        aspect-ratio: 1 / 1.4142;
      }
      .open {
        grid-area: 1 / 1;
        place-items: end center;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
      }
      .open .spinner {
        place-self: center;
        color: var(--_line);
      }
      .open img {
        display: block;
        min-height: 0;
        max-width: 100%;
        max-height: 100%;
        border-radius: var(--_page-radius);
        box-shadow: var(--_shadow);
        pointer-events: none;
      }
      .add {
        padding: calc(var(--_space) * 2);
        border: 2px dashed var(--_line);
        border-radius: max(var(--_page-radius), var(--_radius));
        color: var(--_brand-text);
        font-weight: var(--_font-weight-control);
      }
      .caption {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 0.9375em;
        font-weight: var(--_font-weight-control);
      }
      .more {
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        margin-inline-end: -10px;
        color: var(--_text-soft);
      }
      .menu {
        /* Over the picture. Enlarged text makes room for itself. */
        grid-area: 1 / 1;
        z-index: 1;
        align-self: end;
        display: grid;
        padding: var(--_space);
        border-radius: var(--_radius);
        background: var(--_surface-raised);
        box-shadow: var(--_shadow);
      }
      .menu button {
        min-height: 44px;
        padding: calc(var(--_space) * 2) calc(var(--_space) * 3);
        border-radius: calc(var(--_radius) - 2px);
        text-align: start;
      }
      .menu .remove {
        color: var(--_danger);
      }
      li[data-lifted] {
        z-index: 2;
        opacity: 0.85;
        cursor: grabbing;
      }
      li[data-target] .open {
        outline: 3px solid var(--_brand-text);
        outline-offset: 4px;
      }
      :host([data-wide]) ul {
        grid-template-columns: repeat(
          auto-fill,
          minmax(var(--_page-width), 1fr)
        );
      }
      :host([data-wide]) .controls {
        padding-block: calc(var(--_space) * 2)
          calc(var(--_space) * 3 + var(--_safe-bottom));
        justify-content: end;
        grid-template-columns: minmax(0, 280px);
      }
      :host([data-wide]) .top {
        padding-block: calc(var(--_space) + var(--_safe-top)) 0;
      }
    `,
  ];
}
