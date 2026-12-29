import { svg, type SVGTemplateResult } from 'lit';

const icon = (content: SVGTemplateResult): SVGTemplateResult => svg`<svg
  class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"
  aria-hidden="true">${content}</svg>`;

export const lightIcon = icon(
  svg`<path d="M13 2.5 5.5 13.5H12l-1 8 7.5-11H12z"/>`,
);
export const cameraIcon = icon(
  svg`<path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z"/><path d="M9 13.5a3 3 0 0 1 5.4-1.8M15 13.5a3 3 0 0 1-5.4 1.8"/><path d="M14.7 9.9v2h-2M9.3 17.1v-2h2"/>`,
);
export const moreIcon = icon(
  svg`<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="3"/>`,
);
export const closeIcon = icon(svg`<path d="m6 6 12 12M18 6 6 18"/>`);
/** A sheet with a quarter turn clockwise, so that it does not read as "load again". */
export const rotateIcon = icon(
  svg`<path d="M2.5 9.5H12v11H2.5z"/><path d="M8 3.5h5a6 6 0 0 1 6 6v4"/><path d="m16 10.5 3 3 3-3"/>`,
);
