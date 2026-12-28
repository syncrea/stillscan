/**
 * The three layers: `brand` holds the few values an app sets first,
 * `semantic` derives roles from them, `component` belongs to one control.
 */
export type TokenLayer = 'brand' | 'semantic' | 'component';

/** One documented design token. Set it as the CSS custom property `--stillscan-<name>`. */
export interface DesignToken {
  readonly name: string;
  readonly layer: TokenLayer;
  readonly description: string;
  /** Default in the light look. Refers to other tokens as `var(--_name)`. */
  readonly light: string;
  /** Default in the dark look, if it differs. */
  readonly dark?: string;
  /**
   * Better defaults for browsers that can calculate with colours (Safari 18,
   * Chrome 119 and later). The others use the plain ones above.
   */
  readonly derived?: { readonly light: string; readonly dark?: string };
}

/** Black or white, whichever is easier to read on the colour. Always reaches 4.5:1. */
const readableOn = (color: string): string => {
  // 0.179 is the luminance at which black and white contrast equally.
  const isDark = 'clamp(0, (0.179 - y) * 100000, 1)';
  return `color(from ${color} xyz-d65 calc(0.9505 * ${isDark}) ${isDark} calc(1.089 * ${isDark}))`;
};

/** A colour with the brand's hue. */
const tint = (lightness: number, chroma: number): string =>
  `oklch(from var(--_brand) ${lightness} calc(c * ${chroma}) h)`;

/** Every design token of the components, in the order of the README. */
export const DESIGN_TOKENS: readonly DesignToken[] = [
  {
    name: 'brand',
    layer: 'brand',
    description: 'The one brand colour. Everything below follows it.',
    light: '#2438e8',
  },
  {
    name: 'signal',
    layer: 'brand',
    description: 'Marks the page that was found, and the shutter.',
    light: '#ff5b35',
  },
  {
    name: 'font',
    layer: 'brand',
    description: 'Font family. The package loads no fonts.',
    light:
      "'Geist Sans', Geist, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
  },
  {
    name: 'radius',
    layer: 'brand',
    description: 'Corner radius of controls.',
    light: '6px',
  },
  {
    name: 'space',
    layer: 'brand',
    description: 'Unit of all distances.',
    light: '4px',
  },

  {
    name: 'on-brand',
    layer: 'semantic',
    description: 'Text on the brand colour.',
    light: '#fff',
    derived: { light: readableOn('var(--_brand)') },
  },
  {
    name: 'brand-text',
    layer: 'semantic',
    description: 'The brand colour as text and focus ring on a surface.',
    light: 'var(--_brand)',
    dark: 'var(--_text)',
    derived: {
      light: 'oklch(from var(--_brand) min(l, 0.5) c h)',
      dark: 'oklch(from var(--_brand) max(l, 0.76) min(c, 0.13) h)',
    },
  },
  {
    name: 'surface',
    layer: 'semantic',
    description: 'Background of the screens without a camera picture.',
    light: '#f5f6fb',
    dark: '#0b0e26',
    derived: { light: tint(0.974, 0.027), dark: tint(0.18, 0.2) },
  },
  {
    name: 'surface-raised',
    layer: 'semantic',
    description: 'Background of menus and notices.',
    light: '#fff',
    dark: '#151a3d',
    derived: { light: '#fff', dark: tint(0.24, 0.25) },
  },
  {
    name: 'text',
    layer: 'semantic',
    description: 'Text on a surface.',
    light: '#0e1233',
    dark: '#f1f3ff',
    derived: { light: tint(0.2, 0.25), dark: tint(0.965, 0.06) },
  },
  {
    name: 'text-soft',
    layer: 'semantic',
    description: 'Longer and less important text.',
    light: '#3d4368',
    dark: '#bcc3ea',
    derived: { light: tint(0.4, 0.25), dark: tint(0.82, 0.21) },
  },
  {
    name: 'line',
    layer: 'semantic',
    description: 'Borders and dashed outlines.',
    light: '#8089b8',
    dark: '#6872a8',
    derived: { light: tint(0.64, 0.25), dark: tint(0.56, 0.32) },
  },
  {
    name: 'danger',
    layer: 'semantic',
    description: 'Deleting and discarding.',
    light: '#b3202a',
    dark: '#ff9a96',
  },
  {
    name: 'camera-surface',
    layer: 'semantic',
    description: 'Behind the camera picture and around photos, light and dark.',
    light: '#0c0f24',
    derived: { light: tint(0.18, 0.15) },
  },
  {
    name: 'on-camera',
    layer: 'semantic',
    description: 'Text and icons on `camera-surface`.',
    light: '#fff',
  },
  {
    name: 'paper',
    layer: 'semantic',
    description: 'Drawn paper: on the start screen and the page counter.',
    light: '#fff',
  },
  {
    name: 'shadow',
    layer: 'semantic',
    description: 'Shadow under pages, menus and notices.',
    light: '0 8px 24px rgb(14 18 51 / 0.2)',
    dark: '0 8px 24px rgb(0 0 0 / 0.5)',
  },
  {
    name: 'font-size',
    layer: 'semantic',
    description: 'Base text size. Other sizes are relative to it.',
    light: '1rem',
  },
  {
    name: 'font-weight',
    layer: 'semantic',
    description: 'Weight of running text.',
    light: '400',
  },
  {
    name: 'font-weight-strong',
    layer: 'semantic',
    description: 'Weight of titles.',
    light: '600',
  },
  {
    name: 'font-weight-control',
    layer: 'semantic',
    description: 'Weight of buttons and hints.',
    light: '500',
  },
  {
    name: 'duration',
    layer: 'semantic',
    description: 'Length of transitions. Zero with reduced motion.',
    light: '180ms',
  },
  {
    name: 'safe-top',
    layer: 'semantic',
    description: 'Space for the notch. Set to 0px if the app keeps it free.',
    light: 'env(safe-area-inset-top, 0px)',
  },
  {
    name: 'safe-right',
    layer: 'semantic',
    description: 'Same for the right edge.',
    light: 'env(safe-area-inset-right, 0px)',
  },
  {
    name: 'safe-bottom',
    layer: 'semantic',
    description: 'Same for the home indicator.',
    light: 'env(safe-area-inset-bottom, 0px)',
  },
  {
    name: 'safe-left',
    layer: 'semantic',
    description: 'Same for the left edge.',
    light: 'env(safe-area-inset-left, 0px)',
  },

  {
    name: 'button-background',
    layer: 'component',
    description: 'Main button.',
    light: 'var(--_brand)',
  },
  {
    name: 'button-text',
    layer: 'component',
    description: 'Text of the main button. Set it along with the background.',
    light: 'var(--_on-brand)',
  },
  {
    name: 'button-radius',
    layer: 'component',
    description: 'Corner radius of buttons.',
    light: 'var(--_radius)',
  },
  {
    name: 'button-height',
    layer: 'component',
    description: 'Height of the main button. Never below 44px.',
    light: '50px',
  },
  {
    name: 'start-background',
    layer: 'component',
    description: 'Background of the start screen.',
    light: 'var(--_brand)',
  },
  {
    name: 'start-text',
    layer: 'component',
    description: 'Text on the start screen. Set it along with the background.',
    light: 'var(--_on-brand)',
  },
  {
    name: 'hint-background',
    layer: 'component',
    description: 'The hint over the camera picture.',
    light: 'var(--_on-camera)',
  },
  {
    name: 'hint-text',
    layer: 'component',
    description: 'Text of the hint.',
    light: 'var(--_camera-surface)',
  },
  {
    name: 'hint-radius',
    layer: 'component',
    description: 'Corner radius of the hint.',
    light: 'var(--_radius)',
  },
  {
    name: 'hint-progress',
    layer: 'component',
    description: 'Line in the hint that grows with the quality of the picture.',
    light: 'var(--_brand)',
  },
  {
    name: 'bar-background',
    layer: 'component',
    description: 'Bar with the shutter.',
    light: 'var(--_camera-surface)',
  },
  {
    name: 'bar-text',
    layer: 'component',
    description: 'Text in the bar with the shutter.',
    light: 'var(--_on-camera)',
  },
  {
    name: 'shutter-color',
    layer: 'component',
    description: 'Inside of the shutter.',
    light: 'var(--_signal)',
  },
  {
    name: 'shutter-size',
    layer: 'component',
    description: 'Size of the shutter.',
    light: '68px',
  },
  {
    name: 'shutter-radius',
    layer: 'component',
    description: 'Corner radius of the shutter. 50% is a circle.',
    light: '50%',
  },
  {
    name: 'outline-color',
    layer: 'component',
    description: 'Outline and corners of the page, and the capture ring.',
    light: 'var(--_signal)',
  },
  {
    name: 'outline-width',
    layer: 'component',
    description: 'Width of the outline.',
    light: '3px',
  },
  {
    name: 'handle-size',
    layer: 'component',
    description: 'Visible size of a corner. The touch area is always 44px.',
    light: '18px',
  },
  {
    name: 'handle-color',
    layer: 'component',
    description: 'Inside of a corner.',
    light: '#fff',
  },
  {
    name: 'magnifier-size',
    layer: 'component',
    description: 'Diameter of the magnifier.',
    light: '112px',
  },
  {
    name: 'segment-background',
    layer: 'component',
    description: 'The chosen look.',
    light: 'var(--_text)',
  },
  {
    name: 'segment-text',
    layer: 'component',
    description: 'Text of the chosen look.',
    light: 'var(--_surface)',
  },
  {
    name: 'page-radius',
    layer: 'component',
    description: 'Corner radius of page pictures.',
    light: '2px',
  },
  {
    name: 'page-width',
    layer: 'component',
    description: 'Smallest width of a page in the list.',
    light: '116px',
  },
];

const declare = (valueOf: (token: DesignToken) => string | undefined): string =>
  DESIGN_TOKENS.map((token) => ({ name: token.name, value: valueOf(token) }))
    .filter(({ value }) => value !== undefined)
    .map(({ name, value }) => `--_${name}: var(--stillscan-${name}, ${value});`)
    .join('\n');

const DARK = ":host([theme='dark'])";
const DARK_BY_SYSTEM = ":host(:not([theme='light']))";

const looks = (light: string, dark: string): string => `
:host { ${light} }
@media (prefers-color-scheme: dark) { ${DARK_BY_SYSTEM} { ${dark} } }
${DARK} { ${dark} }`;

/**
 * The tokens as private properties of a component. Reading the public ones
 * with a default, instead of setting them, lets an app set them on any
 * element further up.
 */
export const tokenCss = `
${looks(
  declare((token) => token.light),
  declare((token) => token.dark),
)}
@supports (color: color(from red xyz-d65 x y z)) {
${looks(
  declare((token) => token.derived?.light),
  declare((token) => token.derived?.dark),
)}
}
:host { color-scheme: light; }
@media (prefers-color-scheme: dark) { ${DARK_BY_SYSTEM} { color-scheme: dark; } }
${DARK} { color-scheme: dark; }
@media (prefers-reduced-motion: reduce) { :host { --_duration: 0ms; } }
`;
