/** What the theme editor sets. */
export interface ThemeSettings {
  readonly brand: string;
  /** In pixels. */
  readonly radius: number;
  /** Empty for the default of the components. */
  readonly font: string;
  /** `system` leaves the attribute out. */
  readonly look: 'system' | 'light' | 'dark';
}

/** The defaults of the components. A test compares them with the package. */
export const DEFAULT_THEME: ThemeSettings = {
  brand: '#2438e8',
  radius: 6,
  font: '',
  look: 'system',
};

/** Fonts that need no download. */
export const FONT_CHOICES: readonly {
  readonly label: string;
  readonly value: string;
}[] = [
  { label: 'Default', value: '' },
  { label: 'System', value: 'system-ui, sans-serif' },
  { label: 'Serif', value: "Georgia, 'Times New Roman', serif" },
  { label: 'Monospace', value: 'ui-monospace, Menlo, Consolas, monospace' },
];

/** The tokens to set. What equals the default is left out, except for the brand colour. */
export const themeTokens = ({
  brand,
  radius,
  font,
}: ThemeSettings): Readonly<Record<string, string>> => ({
  '--stillscan-brand': brand,
  ...(radius !== DEFAULT_THEME.radius && {
    '--stillscan-radius': `${radius}px`,
  }),
  ...(font !== '' && { '--stillscan-font': font }),
});

/** The CSS to copy. */
export const themeCss = (settings: ThemeSettings): string =>
  [
    'stillscan-scanner {',
    ...Object.entries(themeTokens(settings)).map(
      ([name, value]) => `  ${name}: ${value};`,
    ),
    '}',
  ].join('\n');

/** The element to go with it: the look is an attribute, not CSS. */
export const themeHtml = ({ look }: ThemeSettings): string =>
  `<stillscan-scanner${look === 'system' ? '' : ` theme="${look}"`}></stillscan-scanner>`;
