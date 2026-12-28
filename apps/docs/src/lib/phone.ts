/** Reads a phone and its browser from the user agent. */

/** Apps that show web pages themselves, where the camera or saving a file often fails. */
const APPS: readonly (readonly [RegExp, string])[] = [
  [/Instagram/, 'Instagram'],
  [/FBAN\/Messenger|FB_IAB\/MESSENGER|FB_IAB\/Orca/i, 'Messenger'],
  [/FBAN|FBAV|FB_IAB/, 'Facebook'],
  [/WhatsApp/, 'WhatsApp'],
  [/Telegram/, 'Telegram'],
  [/\bLine\//, 'LINE'],
  [/MicroMessenger/, 'WeChat'],
  [/Snapchat/, 'Snapchat'],
  [/musical_ly|BytedanceWebview|TikTok/i, 'TikTok'],
  [/LinkedInApp/, 'LinkedIn'],
];

const isApple = (userAgent: string): boolean =>
  /iPhone|iPad|iPod/.test(userAgent);

/** The app around the page, or nothing in a real browser. Not every app can be told. */
export const findSurroundingApp = (userAgent: string): string | undefined => {
  const known = APPS.find(([pattern]) => pattern.test(userAgent));
  if (known) {
    return known[1];
  }
  // Android marks its web views. On an iPhone they lack the word Safari.
  const isWebView = isApple(userAgent)
    ? !/Safari\//.test(userAgent)
    : /Android.*; wv\)/.test(userAgent);
  return isWebView ? 'another app' : undefined;
};

const BROWSERS: readonly (readonly [string, RegExp])[] = [
  ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
  ['Edge', /Edg(?:A|iOS)?\/([\d.]+)/],
  ['Opera', /(?:OPR|OPT|OPiOS)\/([\d.]+)/],
  ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
  ['DuckDuckGo', /(?:DuckDuckGo|Ddg)\/([\d.]+)/],
  ['Chrome', /(?:Chrome|CriOS|HeadlessChrome)\/([\d.]+)/],
  ['Safari', /Version\/([\d.]+).*Safari\//],
];

/** `Safari 26.0`, without the parts of a version that say nothing. */
export const describeBrowser = (userAgent: string): string => {
  const found = BROWSERS.flatMap(([name, pattern]) => {
    const version = pattern.exec(userAgent)?.[1];
    return version
      ? [`${name} ${version.split('.').slice(0, 2).join('.')}`]
      : [];
  });
  return found[0] ?? 'unknown browser';
};

export type PhoneKind = 'iPhone' | 'iPad' | 'Android' | 'computer';

/** An iPad says that it is a Mac, but no Mac has a touch screen. */
export const findPhoneKind = (
  userAgent: string,
  touchPoints: number,
): PhoneKind =>
  /iPhone|iPod/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : 'computer';

/** Browsers do not always tell the true version: Safari has stopped counting at iOS 18. */
export const describeSystem = (
  kind: PhoneKind,
  userAgent: string,
  platformVersion?: string,
): string => {
  const version =
    platformVersion ||
    (kind === 'Android'
      ? /Android ([\d.]+)/.exec(userAgent)?.[1]
      : /OS (\d+(?:_\d+)*) like Mac/.exec(userAgent)?.[1].replaceAll('_', '.'));
  const name = {
    iPhone: 'iOS',
    iPad: 'iPadOS',
    Android: 'Android',
    computer: 'computer',
  }[kind];
  return version ? `${name} ${version}` : name;
};
