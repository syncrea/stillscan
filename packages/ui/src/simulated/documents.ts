import type {
  EnhancementPreset,
  PageRotation,
  Quad,
  Size,
} from '@syncrea/stillscan';
import { project, sheetToPicture } from './geometry';

/** A fictional document. Names, addresses and amounts are made up. */
interface SheetText {
  readonly sender: readonly [string, string, string];
  readonly accent: string;
  readonly title: string;
  readonly intro: readonly string[];
  readonly rows: readonly (readonly [string, string])[];
  readonly closing: string;
}

const SHEETS: readonly SheetText[] = [
  {
    sender: ['Gartenbau Lindenhof', 'Musterweg 12', '8000 Beispielstadt'],
    accent: '#3d7a4c',
    title: 'Rechnung 2041',
    intro: [
      'Gartenpflege Herbst, ausgeführt am 14. Oktober.',
      'Zahlbar innert 30 Tagen.',
    ],
    rows: [
      ['Hecke schneiden, 6 Std.', '468.00'],
      ['Rasen vertikutieren', '190.00'],
      ['Laub entfernen', '124.50'],
      ['Winterschutz Rosen', '86.00'],
      ['Entsorgung Grüngut', '45.00'],
      ['MWST 8.1 %', '73.99'],
      ['Total CHF', '987.49'],
    ],
    closing: 'Vielen Dank für Ihren Auftrag.',
  },
  {
    sender: ['Velo Sonnenberg', 'Beispielgasse 3', '3000 Musterstadt'],
    accent: '#b5552b',
    title: 'Quittung 318',
    intro: ['Grosser Service, abgeholt am 2. November.', 'Bar bezahlt.'],
    rows: [
      ['Service komplett', '180.00'],
      ['Bremsbeläge, 2 Paar', '48.00'],
      ['Kette 11-fach', '59.90'],
      ['MWST 8.1 %', '23.32'],
      ['Total CHF', '311.22'],
    ],
    closing: 'Gute Fahrt und bis zum nächsten Mal.',
  },
  {
    sender: ['Musikschule Seefeld', 'Musterplatz 7', '6000 Beispielstadt'],
    accent: '#3a5a9b',
    title: 'Kursbestätigung',
    intro: [
      'Klavier für Erwachsene, Frühlingssemester.',
      'Beginn am 12. Februar um 18.30 Uhr.',
    ],
    rows: [
      ['Lektionen', '16'],
      ['Dauer je Lektion', '40 Min.'],
      ['Raum', '204'],
      ['Kursgeld CHF', '880.00'],
    ],
    closing: 'Wir freuen uns auf Sie.',
  },
];

export const SHEET_COUNT = SHEETS.length;

/** A4 at about 100 dpi, enough to read on a phone. */
export const SHEET_SIZE: Size = { width: 840, height: 1188 };

const FONT = "'Geist Sans', Geist, system-ui, sans-serif";

export const createCanvas = ({ width, height }: Size): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

export const contextOf = (
  canvas: HTMLCanvasElement,
): CanvasRenderingContext2D => {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    throw new Error('This browser has no 2D canvas.');
  }
  return context;
};

/** Draws a document flat, as a printer would. */
export const drawSheet = (index: number): HTMLCanvasElement => {
  const { sender, accent, title, intro, rows, closing } =
    SHEETS[index % SHEETS.length];
  const canvas = createCanvas(SHEET_SIZE);
  const c = contextOf(canvas);
  const [left, right] = [72, SHEET_SIZE.width - 72];
  const write = (
    text: string,
    y: number,
    size: number,
    { weight = 400, isRight = false } = {},
  ): void => {
    c.font = `${weight} ${size}px ${FONT}`;
    c.textAlign = isRight ? 'right' : 'left';
    c.fillText(text, isRight ? right : left, y);
  };
  c.fillStyle = '#fff';
  c.fillRect(0, 0, SHEET_SIZE.width, SHEET_SIZE.height);
  c.fillStyle = accent;
  c.beginPath();
  c.arc(left + 30, 106, 30, Math.PI, Math.PI * 1.5);
  c.lineTo(left + 60, 76);
  c.lineTo(left + 60, 106);
  c.arc(left + 30, 106, 30, 0, Math.PI);
  c.fill();
  c.fillStyle = '#1b1d2a';
  sender.forEach((line, i) =>
    write(line, 92 + i * 31, 21, {
      weight: i === 0 ? 600 : 400,
      isRight: true,
    }),
  );
  write(title, 268, 46, { weight: 600 });
  intro.forEach((line, i) => write(line, 326 + i * 32, 21));
  rows.forEach(([label, value], i) => {
    const y = 446 + i * 58;
    const isTotal = label.startsWith('Total');
    const style = { weight: isTotal ? 600 : 400 };
    write(label, y, isTotal ? 28 : 22, style);
    write(value, y, isTotal ? 28 : 22, { ...style, isRight: true });
    c.fillRect(left, y + 20, right - left, isTotal ? 4 : 1);
  });
  write(closing, SHEET_SIZE.height - 90, 21);
  return canvas;
};

/** Cells per side when a sheet is laid into a picture. A canvas has no perspective, but small enough triangles hide that. */
const MESH = { across: 6, down: 8 };

/** Draws a desk and the sheet lying on it with these corners. */
export const drawDesk = (
  canvas: HTMLCanvasElement,
  sheet?: { readonly image: HTMLCanvasElement; readonly quad: Quad },
): void => {
  const c = contextOf(canvas);
  const { width, height } = canvas;
  const desk = c.createLinearGradient(0, 0, width * 0.4, height);
  desk.addColorStop(0, '#6b5a4a');
  desk.addColorStop(1, '#3d342c');
  c.fillStyle = desk;
  c.fillRect(0, 0, width, height);
  if (!sheet) {
    return;
  }
  const { image, quad } = sheet;
  const map = sheetToPicture(image, quad);
  const corners = [
    quad.topLeft,
    quad.topRight,
    quad.bottomRight,
    quad.bottomLeft,
  ];
  c.save();
  c.shadowColor = 'rgb(20 12 5 / 0.55)';
  c.shadowBlur = width / 24;
  c.shadowOffsetY = width / 40;
  c.fillStyle = '#fff';
  c.beginPath();
  corners.forEach(({ x, y }) => c.lineTo(x, y));
  c.fill();
  c.restore();

  const [stepX, stepY] = [image.width / MESH.across, image.height / MESH.down];
  for (let row = 0; row < MESH.down; row++) {
    for (let column = 0; column < MESH.across; column++) {
      const [x0, y0] = [column * stepX, row * stepY];
      const a = project(map, x0, y0);
      const b = project(map, x0 + stepX, y0);
      const d = project(map, x0, y0 + stepY);
      const e = project(map, x0 + stepX, y0 + stepY);
      // One affine piece per cell. The overlap hides the seams.
      const overlap = 1.5;
      c.save();
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x + overlap, b.y);
      c.lineTo(e.x + overlap, e.y + overlap);
      c.lineTo(d.x, d.y + overlap);
      c.clip();
      c.transform(
        (b.x - a.x + e.x - d.x) / 2 / stepX,
        (b.y - a.y + e.y - d.y) / 2 / stepX,
        (d.x - a.x + e.x - b.x) / 2 / stepY,
        (d.y - a.y + e.y - b.y) / 2 / stepY,
        a.x,
        a.y,
      );
      c.drawImage(image, -x0, -y0);
      c.restore();
    }
  }
  // Light falls from the left, so the looks have something to even out.
  const light = c.createLinearGradient(0, 0, width, height * 0.5);
  light.addColorStop(0, 'rgb(255 236 205 / 0.12)');
  light.addColorStop(1, 'rgb(30 18 8 / 0.22)');
  c.fillStyle = light;
  c.beginPath();
  corners.forEach(({ x, y }) => c.lineTo(x, y));
  c.fill();
};

/** Paper brightness the simulated light leads to; everything above becomes white. */
const PAPER = 176;
const INK = 38;

const stretch = (value: number): number =>
  Math.min(255, Math.max(0, ((value - INK) * 255) / (PAPER - INK)));

/** A copy of a picture, rotated clockwise. */
export const rotate = (
  image: HTMLCanvasElement,
  rotation: PageRotation,
): HTMLCanvasElement => {
  const { width, height } = image;
  const isOnItsSide = rotation === 90 || rotation === 270;
  const canvas = createCanvas(
    isOnItsSide ? { width: height, height: width } : image,
  );
  const c = contextOf(canvas);
  // Every pixel lands on exactly one, so nothing may be blended.
  c.imageSmoothingEnabled = false;
  switch (rotation) {
    case 90:
      c.setTransform(0, 1, -1, 0, height, 0);
      break;
    case 180:
      c.setTransform(-1, 0, 0, -1, width, height);
      break;
    case 270:
      c.setTransform(0, -1, 1, 0, 0, width);
      break;
  }
  c.drawImage(image, 0, 0);
  return canvas;
};

/** Straightens the part of a picture inside the corners and applies a look. */
export const straighten = (
  source: HTMLCanvasElement,
  quad: Quad,
  size: Size,
  look: EnhancementPreset,
): HTMLCanvasElement => {
  const from = contextOf(source).getImageData(
    0,
    0,
    source.width,
    source.height,
  );
  const canvas = createCanvas(size);
  const c = contextOf(canvas);
  const to = c.createImageData(canvas.width, canvas.height);
  const map = sheetToPicture(canvas, quad);
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const at = project(map, x + 0.5, y + 0.5);
      const column = Math.min(source.width - 1, Math.max(0, Math.floor(at.x)));
      const row = Math.min(source.height - 1, Math.max(0, Math.floor(at.y)));
      const i = (row * source.width + column) * 4;
      const o = (y * canvas.width + x) * 4;
      const [r, g, b] = [from.data[i], from.data[i + 1], from.data[i + 2]];
      const grey = 0.3 * r + 0.59 * g + 0.11 * b;
      const isColour = look === 'original' || look === 'colour';
      const finish = (channel: number): number => {
        const value = isColour ? channel : grey;
        return look === 'original'
          ? value
          : look === 'black-white'
            ? value > (PAPER + INK) / 2
              ? 255
              : 0
            : stretch(value);
      };
      to.data[o] = finish(r);
      to.data[o + 1] = finish(g);
      to.data[o + 2] = finish(b);
      to.data[o + 3] = 255;
    }
  }
  c.putImageData(to, 0, 0);
  return canvas;
};
