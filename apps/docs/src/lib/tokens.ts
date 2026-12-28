import type { DesignToken, TokenLayer } from '@syncrea/stillscan-ui/elements';

/** A default as the token table shows it. */
export interface TokenDefault {
  readonly look: 'both' | 'light' | 'dark';
  readonly value: string;
  /** Browsers that can calculate with colours take it from the brand colour; `value` is for the others. */
  readonly isFromBrand: boolean;
}

export interface TokenRow {
  readonly name: string;
  readonly description: string;
  readonly defaults: readonly TokenDefault[];
}

export const LAYER_TITLES: Readonly<Record<TokenLayer, string>> = {
  brand: 'Brand',
  semantic: 'Semantic',
  component: 'Component',
};

/** `var(--_brand)` inside the package is `--stillscan-brand` for an app. */
const publicValue = (value: string): string =>
  value.replace(/var\(--_([\w-]+)\)/g, '--stillscan-$1');

const toDefault = (
  look: TokenDefault['look'],
  value: string,
  derived: string | undefined,
): TokenDefault => ({
  look,
  value: publicValue(value),
  isFromBrand: derived?.includes('var(--_brand)') ?? false,
});

export const toTokenRow = ({
  name,
  description,
  light,
  dark,
  derived,
}: DesignToken): TokenRow => ({
  name: `--stillscan-${name}`,
  description,
  defaults:
    dark === undefined && derived?.dark === undefined
      ? [toDefault('both', light, derived?.light)]
      : [
          toDefault('light', light, derived?.light),
          toDefault('dark', dark ?? light, derived?.dark),
        ],
});

export interface TokenGroup {
  readonly title: string;
  readonly rows: readonly TokenRow[];
}

/** The token table, one group per layer, straight from the package's data. */
export const toTokenGroups = (
  tokens: readonly DesignToken[],
): readonly TokenGroup[] =>
  (Object.keys(LAYER_TITLES) as TokenLayer[]).map((layer) => ({
    title: LAYER_TITLES[layer],
    rows: tokens.filter((token) => token.layer === layer).map(toTokenRow),
  }));
