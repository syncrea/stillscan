import {
  createDocument,
  DOCUMENT_KINDS,
  documentWords,
  type FictionalDocument,
} from './documents';

const amounts = (document: FictionalDocument): readonly number[] =>
  document.texts
    .filter(({ text }) => /^[\d']+\.\d\d$/.test(text))
    .map(({ text }) => Number(text.replaceAll("'", '')));

describe('createDocument', () => {
  it.each(DOCUMENT_KINDS)(
    'repeats a %s by its seed and stays on the paper',
    (kind) => {
      expect(createDocument(kind, 7)).toEqual(createDocument(kind, 7));
      expect(createDocument(kind, 7)).not.toEqual(createDocument(kind, 8));
      for (let seed = 0; seed < 30; seed++) {
        const { size, texts } = createDocument(kind, seed);
        texts.forEach(({ x, baseline, text, size: font, align }) => {
          // Letters are about half as wide as high.
          const end = align === 'left' ? x + text.length * font * 0.5 : x;
          expect(end).toBeLessThan(size.width);
          expect(baseline).toBeLessThan(size.height);
        });
      }
    },
  );

  it('adds up its receipts, so tests can check numbers', () => {
    const values = amounts(createDocument('receipt', 3));
    const total = values[values.length - 1];
    const sum = values.slice(0, -1).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(sum);
  });

  it('lists the words in reading order', () => {
    const words = documentWords(createDocument('form', 1));
    expect(words.slice(0, 3)).toEqual(['Declaration', 'of', 'Teapots']);
    expect(words).not.toContain('');
  });
});
