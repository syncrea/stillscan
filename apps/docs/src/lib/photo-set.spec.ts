import { describe, expect, it } from 'vitest';

import {
  buildPhotoSetFile,
  isWholePicture,
  photoSetFileName,
  scaleCorners,
  type CollectedPhoto,
} from './photo-set';

const quad = {
  topLeft: { x: 300, y: 400 },
  topRight: { x: 2700, y: 420 },
  bottomRight: { x: 2650, y: 3600 },
  bottomLeft: { x: 320, y: 3580 },
};
const source = { width: 3000, height: 4000 };
const small = { width: 384, height: 512 };

const photo: CollectedPhoto = {
  id: 'a-1',
  takenAt: 1_767_000_000_000,
  ...small,
  corners: scaleCorners(quad, source, small),
  model: 'detector 1.0.0',
  picture: 'data:image/jpeg;base64,AAAA',
};
const phone = {
  model: 'Pixel <7>',
  isModelTyped: true,
  system: 'Android 16',
  browser: 'Chrome 150.0',
};
const about = { createdAt: '2026-12-29T10:00:00.000Z', sdkVersion: '1', phone };

describe('the corners', () => {
  it('fit the small photo and run clockwise from the top left', () => {
    expect(photo.corners).toEqual([
      [38.4, 51.2],
      [345.6, 53.8],
      [339.2, 460.8],
      [41, 458.2],
    ]);
  });

  it('are untouched only when all four lie in the corners of the picture', () => {
    const whole = {
      topLeft: { x: 0, y: 0 },
      topRight: { x: 3000, y: 0 },
      bottomRight: { x: 3000, y: 4000 },
      bottomLeft: { x: 0, y: 4000 },
    };
    expect(isWholePicture(whole, source)).toBe(true);
    expect(isWholePicture(quad, source)).toBe(false);
    expect(
      isWholePicture({ ...whole, topLeft: { x: 200, y: 200 } }, source),
    ).toBe(false);
  });
});

describe('the file', () => {
  const html = buildPhotoSetFile(about, [
    photo,
    { ...photo, id: 'b-2', corners: undefined },
  ]);

  it('holds every picture once, and the data beside it', () => {
    expect(html.match(/data:image/g)).toHaveLength(2);
    const json = /id="photos">(.*)<\/script>/.exec(html)?.[1] ?? '';
    const set = JSON.parse(json);
    expect(set.photos[0]).toEqual({ ...photo, picture: undefined });
    expect(set.photos[1]).not.toHaveProperty('corners');
    expect(html).toContain('id="photo-b-2"');
  });

  it('runs no script and trusts no text', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain('<7>');
  });

  it('is named after the phone and the time', () => {
    expect(photoSetFileName(phone, new Date(2026, 11, 29, 9, 5))).toBe(
      'stillscan-photos-pixel-7-2026-12-29-0905.html',
    );
  });
});
