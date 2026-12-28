import { describe, expect, it } from 'vitest';

import {
  describeBrowser,
  describeSystem,
  findPhoneKind,
  findSurroundingApp,
} from './phone';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI = `${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`;
const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko)';
const CHROME = `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36`;
const IPAD =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

describe('findSurroundingApp', () => {
  it('leaves real browsers alone', () => {
    const chromeOnIphone = `${IPHONE} CriOS/140.0 Mobile/15E148 Safari/604.1`;
    for (const userAgent of [SAFARI, CHROME, IPAD, chromeOnIphone]) {
      expect(findSurroundingApp(userAgent)).toBeUndefined();
    }
  });

  it.each([
    [`${IPHONE} Mobile/15E148 Instagram 360.0`, 'Instagram'],
    [`${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]`, 'Facebook'],
    [`${IPHONE} Mobile/15E148`, 'another app'],
    [CHROME.replace('SM-S921B', 'SM-S921B; wv'), 'another app'],
  ])('recognises %s', (userAgent, app) => {
    expect(findSurroundingApp(userAgent)).toBe(app);
  });
});

describe('describeBrowser', () => {
  it.each([
    [SAFARI, 'Safari 26.0'],
    [CHROME, 'Chrome 140.0'],
    [
      `${ANDROID} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`,
      'Samsung Internet 28.0',
    ],
    [`${IPHONE} FxiOS/140.0 Mobile/15E148 Safari/605.1.15`, 'Firefox 140.0'],
    ['something else', 'unknown browser'],
  ])('names %s', (userAgent, name) => {
    expect(describeBrowser(userAgent)).toBe(name);
  });
});

it('tells an iPad from a Mac by its touch screen', () => {
  expect(findPhoneKind(IPAD, 5)).toBe('iPad');
  expect(findPhoneKind(IPAD, 0)).toBe('computer');
});

it('names the system', () => {
  expect(describeSystem('iPhone', SAFARI)).toBe('iOS 18.6');
  expect(describeSystem('Android', CHROME)).toBe('Android 15');
  expect(describeSystem('Android', CHROME, '16.0.0')).toBe('Android 16.0.0');
  expect(describeSystem('iPad', IPAD)).toBe('iPadOS');
});
