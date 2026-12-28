/**
 * Theme state. The stored choice wins; without one the system preference
 * applies (handled by CSS alone, so no attribute is set until the visitor
 * chooses). The storage key is repeated in the inline script in BaseLayout.
 */
export type Theme = 'light' | 'dark';

const THEME_STORAGE_KEY = 'stillscan-theme';

/** The page background, for the browser's own toolbar. */
const THEME_COLORS: Readonly<Record<Theme, string>> = {
  light: '#f5f6fb',
  dark: '#0b0e26',
};

export const currentTheme = (): Theme => {
  const chosen = document.documentElement.dataset['theme'];
  if (chosen === 'light' || chosen === 'dark') {
    return chosen;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
};

/** Keeps the browser toolbar in step; pages with a blue header have none. */
export const syncThemeColor = (): void => {
  document
    .querySelectorAll<HTMLMetaElement>('meta[data-follows-theme]')
    .forEach((meta) => {
      meta.content = THEME_COLORS[currentTheme()];
    });
};

export const setTheme = (theme: Theme): void => {
  document.documentElement.dataset['theme'] = theme;
  syncThemeColor();
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (error) {
    // Storage can be unavailable (private mode, blocked cookies); the theme
    // still applies for this page view.
    console.warn('Could not store the theme choice', error);
  }
};
