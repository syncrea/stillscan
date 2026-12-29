/**
 * Photos with the corners of the page, collected to test and train the page
 * detector. `training/` reads the file with `import-photos`.
 */
import type { Point, Quad, Size } from '@syncrea/stillscan';

import type { PhoneFacts } from './phone-test-report';
import {
  embedJson,
  escapeHtml,
  FILE_POLICY,
  phoneAndTime,
} from './result-file';

export const PHOTO_SET_FORMAT = 'stillscan-photos';
export const PHOTO_SET_VERSION = 1;

/**
 * Longest side of a photo in the file, in pixels. The model looks at 256 x 256,
 * and training needs some room to crop and turn. This is no protection: the
 * print of a page that fills the photo can still be read, names and amounts
 * as well.
 */
export const PHOTO_LONG_SIDE = 512;

/** Clockwise from the top left, in pixels of the small photo. The order `training/` expects. */
export type Corners = readonly (readonly [x: number, y: number])[];

export interface CollectedPhoto {
  readonly id: string;
  /** By `Date.now()`. Photos taken shortly after each other show the same place. */
  readonly takenAt: number;
  readonly width: number;
  readonly height: number;
  /** What the person confirmed. Left out when there is no page. */
  readonly corners?: Corners;
  /** What the scanner had found. Left out when it found nothing. */
  readonly suggested?: Corners;
  /** The model that made the suggestion, with its version. */
  readonly model: string;
  /** The photo as a `data:` address. */
  readonly picture: string;
}

/** The part of a phone that says which camera and browser took the photos. */
export type PhotoPhone = Pick<
  PhoneFacts,
  'model' | 'isModelTyped' | 'system' | 'browser'
>;

export interface PhotoSet {
  readonly format: typeof PHOTO_SET_FORMAT;
  readonly version: typeof PHOTO_SET_VERSION;
  readonly createdAt: string;
  readonly sdkVersion: string;
  readonly phone: PhotoPhone;
  /** The pictures are image elements with the id `photo-<id>`, so that they are in the file only once. */
  readonly photos: readonly Omit<CollectedPhoto, 'picture'>[];
}

const ORDER = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
] as const satisfies readonly (keyof Quad)[];

/** Corners in pixels of the small photo, to a tenth. */
export const scaleCorners = (quad: Quad, from: Size, to: Size): Corners => {
  const scale = ({ x, y }: Point): readonly [number, number] => [
    Math.round(((x * to.width) / from.width) * 10) / 10,
    Math.round(((y * to.height) / from.height) * 10) / 10,
  ];
  return ORDER.map((corner) => scale(quad[corner]));
};

/** How close to the picture's corner counts as not moved, as a share of its size. */
const UNTOUCHED = 0.01;

/**
 * Whether the outline is still the whole picture. That is where it starts
 * when no page was found, and nobody should confirm it by accident.
 */
export const isWholePicture = (
  quad: Quad,
  { width, height }: Size,
): boolean => {
  const targets = {
    topLeft: [0, 0],
    topRight: [1, 0],
    bottomRight: [1, 1],
    bottomLeft: [0, 1],
  };
  return ORDER.every((corner) => {
    const { x, y } = quad[corner];
    const [right, down] = targets[corner];
    return (
      Math.abs(x / width - right) < UNTOUCHED &&
      Math.abs(y / height - down) < UNTOUCHED
    );
  });
};

export const outlinePoints = (corners: Corners): string =>
  corners.map(([x, y]) => `${x},${y}`).join(' ');

const STYLE = `:root{color-scheme:light dark;--bg:#f5f6fb;--ink:#0e1233;--soft:#3d4368}
@media (prefers-color-scheme:dark){:root{--bg:#0b0e26;--ink:#f1f3ff;--soft:#bcc3ea}}
*{box-sizing:border-box}
body{max-width:1480px;margin:0 auto;padding:32px 20px 64px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
h1{margin:0;font-size:30px;line-height:1.15;letter-spacing:-.02em}
p{margin:8px 0 0;color:var(--soft)}
ol{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:24px 16px;align-items:start;margin:28px 0 0;padding:0;list-style:none}
figure{position:relative;margin:0}
img{display:block;width:100%;height:auto}
svg{position:absolute;top:0;left:0;width:100%}
polygon{fill:none;stroke:#ff4d2e;stroke-width:2;vector-effect:non-scaling-stroke}
.suggested{stroke:#4d8dff;stroke-dasharray:5 4}
figcaption{margin-top:6px;color:var(--soft);font-size:14px}`;

const figure = (
  { id, width, height, corners, suggested, picture }: CollectedPhoto,
  index: number,
): string => {
  const outline = (points: Corners | undefined, name: string): string =>
    points
      ? `<polygon class="${name}" points="${outlinePoints(points)}"/>`
      : '';
  return `<li><figure><img id="photo-${escapeHtml(id)}" src="${escapeHtml(picture)}" width="${width}" height="${height}" alt="Photo ${index + 1}"><svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${outline(suggested, 'suggested')}${outline(corners, 'confirmed')}</svg><figcaption>${index + 1}: ${corners ? 'page' : 'no page'}</figcaption></figure></li>`;
};

export const countPhotos = (count: number): string =>
  count === 1 ? '1 photo' : `${count} photos`;

/** The whole file. It opens in any browser and shows every photo with its outline. */
export const buildPhotoSetFile = (
  about: Pick<PhotoSet, 'createdAt' | 'sdkVersion' | 'phone'>,
  photos: readonly CollectedPhoto[],
): string => {
  const set: PhotoSet = {
    format: PHOTO_SET_FORMAT,
    version: PHOTO_SET_VERSION,
    ...about,
    photos: photos.map((photo) => ({ ...photo, picture: undefined })),
  };
  const { createdAt, phone } = about;
  const from = `${phone.model ?? 'Unknown phone'}, ${phone.system}, ${phone.browser}`;
  const day = `${createdAt.slice(0, 16).replace('T', ' ')} UTC`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${FILE_POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>stillscan: ${countPhotos(photos.length)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${countPhotos(photos.length)}</h1>
<p>${escapeHtml(from)}. ${escapeHtml(day)}. Please send this file to the person who gave you the link.</p>
<p>Red: the confirmed corners. Blue: what the scanner had found.</p>
<ol>${photos.map(figure).join('\n')}</ol>
<script type="application/json" id="photos">${embedJson(set)}</script>
</body>
</html>
`;
};

/** `stillscan-photos-iphone-14-2026-12-28-1405.html` */
export const photoSetFileName = (
  { model, system }: PhotoPhone,
  now: Date,
): string => `stillscan-photos-${phoneAndTime(model ?? system, now)}.html`;
