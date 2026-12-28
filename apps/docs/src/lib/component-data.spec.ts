import { DEFAULT_LABELS, DESIGN_TOKENS } from '@syncrea/stillscan-ui/elements';
import { describe, expect, it } from 'vitest';

import { toLabelGroups } from './labels';
import { splitCode } from './rich-text';
import {
  DEFAULT_THEME,
  FONT_CHOICES,
  themeCss,
  themeHtml,
  themeTokens,
} from './theme-css';
import { toTokenGroups } from './tokens';

const lightDefault = (name: string): string | undefined =>
  DESIGN_TOKENS.find((token) => token.name === name)?.light;

describe('token table', () => {
  const rows = toTokenGroups(DESIGN_TOKENS).flatMap((group) => group.rows);

  it('has every token once', () => {
    expect(rows.map(({ name }) => name).sort()).toEqual(
      DESIGN_TOKENS.map(({ name }) => `--stillscan-${name}`).sort(),
    );
  });

  it('shows nothing of the private names', () => {
    expect(JSON.stringify(rows)).not.toContain('--_');
  });

  it('tells which colours follow the brand', () => {
    const row = rows.find(({ name }) => name === '--stillscan-surface-raised');
    expect(row?.defaults).toEqual([
      { look: 'light', value: '#fff', isFromBrand: false },
      { look: 'dark', value: '#151a3d', isFromBrand: true },
    ]);
  });
});

it('turns every label into a text', () => {
  const rows = toLabelGroups(DEFAULT_LABELS).flatMap((group) => group.rows);
  expect(rows.length).toBeGreaterThan(80);
  for (const { key, text } of rows) {
    expect(text, key).toMatch(/\S/);
    expect(text, key).not.toMatch(/undefined|NaN|\[object/);
  }
});

describe('theme editor', () => {
  it('starts from the defaults of the components', () => {
    expect(DEFAULT_THEME.brand).toBe(lightDefault('brand'));
    expect(`${DEFAULT_THEME.radius}px`).toBe(lightDefault('radius'));
  });

  it('writes only what was changed', () => {
    expect(themeCss(DEFAULT_THEME)).toBe(
      'stillscan-scanner {\n  --stillscan-brand: #2438e8;\n}',
    );
    expect(themeHtml(DEFAULT_THEME)).toBe(
      '<stillscan-scanner></stillscan-scanner>',
    );
  });

  it('writes tokens that exist, and the look as an attribute', () => {
    const settings = {
      brand: '#1f7a5c',
      radius: 14,
      font: FONT_CHOICES[2].value,
      look: 'dark',
    } as const;
    const names = Object.keys(themeTokens(settings));
    expect(names).toHaveLength(3);
    for (const name of names) {
      expect(
        lightDefault(name.replace('--stillscan-', '')),
        name,
      ).toBeDefined();
    }
    expect(themeCss(settings)).toContain('--stillscan-radius: 14px;');
    expect(themeHtml(settings)).toContain(' theme="dark"');
  });
});

it('splits code out of a sentence', () => {
  expect(splitCode('Set `theme` now.')).toEqual([
    { text: 'Set ', isCode: false },
    { text: 'theme', isCode: true },
    { text: ' now.', isCode: false },
  ]);
});
