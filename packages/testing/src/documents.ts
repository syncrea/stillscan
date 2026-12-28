import type { Size } from '@stillscan/core';
import { createRandom, type Random } from './random';

export type DocumentKind = 'letter' | 'invoice' | 'form' | 'receipt';

export const DOCUMENT_KINDS = [
  'letter',
  'invoice',
  'form',
  'receipt',
] as const satisfies readonly DocumentKind[];

/** A line of text. Positions are in millimetres from the page's top left. */
export interface TextItem {
  readonly text: string;
  /** Left edge, or right edge when aligned right. */
  readonly x: number;
  readonly baseline: number;
  /** Font size in millimetres. */
  readonly size: number;
  readonly isBold: boolean;
  readonly align: 'left' | 'right';
}

/** A filled rectangle in millimetres: a rule, a box side or a coloured field. */
export interface BlockItem extends Size {
  readonly x: number;
  readonly y: number;
  readonly colour: readonly [number, number, number];
}

/** A made-up document. Everyone and everything in it is invented. */
export interface FictionalDocument {
  readonly kind: DocumentKind;
  /** Paper size in millimetres. */
  readonly size: Size;
  readonly texts: readonly TextItem[];
  readonly blocks: readonly BlockItem[];
}

const COMPANIES = [
  'Quillfeather & Moss',
  'Papierfuchs Beispiel AG',
  'Turnip Lantern Works',
  'Muster & Mustermann GmbH',
  'Seven Teapots Trading',
];
const PEOPLE = [
  'Wilma Beispiel',
  'Barnaby Inkwell',
  'Rosalind Paperclip',
  'Max Mustermann',
  'Odo Kritzelmeier',
];
const PLACES = [
  '0000 Musterdorf',
  '0001 Beispielhausen',
  '0002 Nowhere-on-Sea',
  '0003 Fantasialingen',
];
const STREETS = [
  'Erfundene Gasse',
  'Imaginary Lane',
  'Beispielweg',
  'Placeholder Road',
];
const GOODS = [
  'Moon cheese, sliced',
  'Left-handed teapot',
  'Bottled north wind',
  'Paper boats, assorted',
  'Umbrella for snails',
  'Singing doorbell',
  'Pocket-size lighthouse',
  'Invisible ink, blue',
  'Clockwork sparrow',
  'Spare Tuesday',
];
const SENTENCES = [
  'Thank you for your letter about the missing teapot.',
  'The snail umbrella you ordered will arrive on a Thursday.',
  'Please keep the lighthouse in a dry place between uses.',
  'Our clockwork sparrows are wound twice a day, at 07:15 and 19:45.',
  'We counted 1,284 paper boats and found none of them seaworthy.',
  'Der Nordwind wurde wie vereinbart in 36 Flaschen abgefüllt.',
  'Bitte prüfen Sie die Größe der Türklingel vor dem Einbau.',
  'The committee met in room 407 and agreed on nothing in particular.',
  'All invisible ink has to be returned before it can be found.',
  'Your reference number is written on the back of the moon.',
];

const INK = [28, 30, 36] as const;
const ACCENTS = [
  [38, 84, 160],
  [150, 40, 50],
  [30, 110, 80],
] as const;

const A4: Size = { width: 210, height: 297 };
const LETTER: Size = { width: 215.9, height: 279.4 };

const text = (
  value: string,
  x: number,
  baseline: number,
  size = 3.9,
  options: Partial<Pick<TextItem, 'isBold' | 'align'>> = {},
): TextItem => ({
  text: value,
  x,
  baseline,
  size,
  isBold: false,
  align: 'left',
  ...options,
});

const rule = (
  x: number,
  y: number,
  width: number,
  height = 0.3,
): BlockItem => ({
  x,
  y,
  width,
  height,
  colour: INK,
});

const money = (cents: number): string => {
  const [whole, rest] = (cents / 100).toFixed(2).split('.');
  return `${whole.replace(/\B(?=(\d{3})+$)/g, "'")}.${rest}`;
};

const date = (random: Random): string =>
  [
    String(random.integer(1, 28)).padStart(2, '0'),
    String(random.integer(1, 12)).padStart(2, '0'),
    random.integer(2031, 2039),
  ].join('.');

const address = (random: Random): readonly string[] => [
  random.pick(PEOPLE),
  `${random.pick(STREETS)} ${random.integer(1, 199)}`,
  random.pick(PLACES),
];

const letterhead = (
  random: Random,
  { width }: Size,
): Pick<FictionalDocument, 'texts' | 'blocks'> => ({
  texts: [
    text(random.pick(COMPANIES), 22, 24, 6.5, { isBold: true }),
    ...address(random).map((line, i) => text(line, 22, 52 + i * 5.5)),
    text(date(random), width - 22, 52, 3.9, { align: 'right' }),
  ],
  blocks: [
    { x: 0, y: 0, width, height: 9, colour: random.pick(ACCENTS) },
    rule(22, 29, width - 44),
  ],
});

const createLetter = (random: Random): FictionalDocument => {
  const head = letterhead(random, LETTER);
  const lines = Array.from({ length: 22 }, (_, i) =>
    // A gap after every few lines, like paragraphs.
    i % 6 === 5 ? '' : random.pick(SENTENCES),
  );
  return {
    kind: 'letter',
    size: LETTER,
    blocks: head.blocks,
    texts: [
      ...head.texts,
      text(`Re: ${random.pick(GOODS)}`, 22, 84, 4.4, { isBold: true }),
      ...lines
        .map((line, i) => text(line, 22, 96 + i * 6.6))
        .filter((item) => item.text !== ''),
      text(random.pick(PEOPLE), 22, 254),
    ],
  };
};

const createInvoice = (random: Random): FictionalDocument => {
  const head = letterhead(random, A4);
  const rows = Array.from({ length: random.integer(8, 13) }, () => {
    const count = random.integer(1, 24);
    const price = random.integer(95, 48_000);
    return { goods: random.pick(GOODS), count, price, sum: count * price };
  });
  const top = 100;
  const end = top + rows.length * 8;
  const total = rows.reduce((sum, row) => sum + row.sum, 0);
  const right = (value: string, x: number, y: number, isBold = false) =>
    text(value, x, y, 3.9, { align: 'right', isBold });
  return {
    kind: 'invoice',
    size: A4,
    blocks: [
      ...head.blocks,
      { x: 22, y: top - 12, width: 166, height: 8, colour: [226, 231, 240] },
      ...rows.map((_, i) => rule(22, top + i * 8 + 2.4, 166, 0.12)),
      rule(120, end + 0.5, 68, 0.5),
    ],
    texts: [
      ...head.texts,
      text(`Invoice ${random.integer(100_000, 999_999)}`, 22, 80, 5.6, {
        isBold: true,
      }),
      text('Item', 24, top - 6.6, 3.7, { isBold: true }),
      right('Count', 116, top - 6.6, true),
      right('Price', 150, top - 6.6, true),
      right('Amount', 186, top - 6.6, true),
      ...rows.flatMap(({ goods, count, price, sum }, i) => [
        text(goods, 24, top + i * 8),
        right(String(count), 116, top + i * 8),
        right(money(price), 150, top + i * 8),
        right(money(sum), 186, top + i * 8),
      ]),
      text('Total', 122, end + 7, 4.4, { isBold: true }),
      text(money(total), 186, end + 7, 4.4, { isBold: true, align: 'right' }),
      text('Payable in buttons within 30 days.', 22, 270, 3.2),
    ],
  };
};

const createForm = (random: Random): FictionalDocument => {
  const fields = [
    ['Name', random.pick(PEOPLE)],
    ['Street', `${random.pick(STREETS)} ${random.integer(1, 199)}`],
    ['Town', random.pick(PLACES)],
    ['Snail owned since', date(random)],
    ['Number of teapots', String(random.integer(0, 99))],
    ['Teapot income', money(random.integer(10_000, 9_000_000))],
    ['Buttons deducted', money(random.integer(1_000, 900_000))],
    ['Lighthouse number', String(random.integer(1_000_000, 9_999_999))],
  ] as const;
  return {
    kind: 'form',
    size: A4,
    blocks: [
      { x: 20, y: 18, width: 170, height: 16, colour: random.pick(ACCENTS) },
      ...fields.flatMap((_, i) => {
        const y = 52 + i * 24;
        return [
          rule(20, y, 170),
          rule(20, y + 14, 170),
          { ...rule(20, y, 0.3), height: 14 },
          { ...rule(189.7, y, 0.3), height: 14 },
        ];
      }),
    ],
    texts: [
      text('Declaration of Teapots', 20, 45, 6, { isBold: true }),
      ...fields.flatMap(([label, value], i) => [
        text(`${i + 1}. ${label}`, 23, 56.5 + i * 24, 2.8),
        text(value, 24, 63.5 + i * 24, 4.6),
      ]),
      text('This form is not valid anywhere.', 20, 260, 3.2),
    ],
  };
};

const createReceipt = (random: Random): FictionalDocument => {
  const rows = Array.from({ length: random.integer(8, 16) }, () => ({
    goods: random.pick(GOODS),
    price: random.integer(50, 9_900),
  }));
  const end = 48 + rows.length * 5.5;
  const total = rows.reduce((sum, row) => sum + row.price, 0);
  return {
    kind: 'receipt',
    size: { width: 80, height: end + 32 },
    blocks: [rule(5, 41, 70), rule(5, end - 1, 70)],
    texts: [
      text(random.pick(COMPANIES), 5, 14, 4.6, { isBold: true }),
      text(random.pick(PLACES), 5, 21, 3.2),
      text(`${date(random)}  Till ${random.integer(1, 9)}`, 5, 34, 3.2),
      ...rows.flatMap(({ goods, price }, i) => [
        text(goods, 5, 48 + i * 5.5, 3.2),
        text(money(price), 75, 48 + i * 5.5, 3.2, { align: 'right' }),
      ]),
      text('Total', 5, end + 6, 4.6, { isBold: true }),
      text(money(total), 75, end + 6, 4.6, { isBold: true, align: 'right' }),
      text('Goods bought in dreams are not refunded.', 5, end + 18, 2.9),
    ],
  };
};

const CREATORS: Readonly<
  Record<DocumentKind, (random: Random) => FictionalDocument>
> = {
  letter: createLetter,
  invoice: createInvoice,
  form: createForm,
  receipt: createReceipt,
};

/** Invents a document. The same kind and seed give the same document. */
export const createDocument = (
  kind: DocumentKind,
  seed: number,
): FictionalDocument => CREATORS[kind](createRandom(seed));

/** The words on a document in reading order, as a text recognition should find them. */
export const documentWords = ({
  texts,
}: FictionalDocument): readonly string[] =>
  [...texts]
    .sort((a, b) => a.baseline - b.baseline || a.x - b.x)
    .flatMap((item) => item.text.split(/\s+/))
    .filter((word) => word !== '');
