import { css, unsafeCSS } from 'lit';
import { tokenCss } from './tokens';

/** The tokens and the controls every component uses. */
export const sharedStyles = [
  unsafeCSS(tokenCss),
  css`
    :host {
      display: block;
      position: relative;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--_surface);
      color: var(--_text);
      font-family: var(--_font);
      font-size: var(--_font-size);
      font-weight: var(--_font-weight);
      line-height: 1.4;
      text-align: start;
      -webkit-text-size-adjust: 100%;
      -webkit-tap-highlight-color: transparent;
    }
    :host([hidden]) {
      display: none;
    }
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }
    h2,
    p {
      margin: 0;
    }
    h2 {
      font-size: inherit;
      font-weight: var(--_font-weight-control);
    }
    h2:focus {
      outline: none;
    }
    button {
      font: inherit;
      color: inherit;
      letter-spacing: inherit;
      background: none;
      border: 0;
      margin: 0;
      padding: 0;
      cursor: pointer;
      touch-action: manipulation;
    }
    button:disabled {
      cursor: default;
      opacity: 0.45;
    }
    button:focus-visible {
      outline: 3px solid var(--_focus, var(--_brand-text));
      outline-offset: 2px;
    }
    .main,
    .side {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: max(44px, var(--_button-height));
      padding: calc(var(--_space) * 2) calc(var(--_space) * 4);
      border-radius: var(--_button-radius);
      font-weight: var(--_font-weight-control);
      text-align: center;
    }
    .main {
      background: var(--_button-background);
      color: var(--_button-text);
      transition: filter var(--_duration);
    }
    .main:active {
      filter: brightness(0.88);
    }
    .side {
      border: 1px solid var(--_line);
    }
    .quiet {
      min-width: 44px;
      min-height: 44px;
      padding: calc(var(--_space) * 2);
      border-radius: var(--_button-radius);
      font-weight: var(--_font-weight-control);
    }
    .icon {
      display: block;
      width: 24px;
      height: 24px;
    }
    .top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: calc(var(--_space) * 2);
      padding: calc(var(--_space) * 2) calc(var(--_space) * 2.5);
      padding-top: calc(var(--_space) * 2 + var(--_safe-top));
    }
    .controls {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: calc(var(--_space) * 4);
      padding: calc(var(--_space) * 4) calc(var(--_space) * 4.5)
        calc(var(--_space) * 5.5 + var(--_safe-bottom));
    }
    .spoken {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .spinner {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      border: 3px solid currentColor;
      border-right-color: transparent;
      animation: turn 0.9s linear infinite;
    }
    @keyframes turn {
      to {
        transform: rotate(1turn);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .spinner {
        animation-duration: 4s;
      }
    }

    /* A picture with its title above and its controls below, or beside it. */
    .frame {
      display: grid;
      height: 100%;
      grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
    }
    .stage {
      position: relative;
      min-height: 0;
    }
    :host([data-wide]) .frame {
      grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) minmax(260px, 38%);
    }
    :host([data-wide]) .frame .stage {
      grid-area: 1 / 1 / 3 / 2;
    }
    :host([data-wide]) .frame .top {
      grid-area: 1 / 2;
      padding-inline-end: calc(var(--_space) * 2.5 + var(--_safe-right));
    }
    :host([data-wide]) .frame .controls {
      grid-area: 2 / 2;
      align-content: end;
      overflow: auto;
      padding-inline-end: calc(var(--_space) * 4.5 + var(--_safe-right));
    }
  `,
];
