/** Only what a reader would call a mistake: case and punctuation at the ends do not count. */
const normalize = (word: string): string =>
  word
    .toLowerCase()
    .replace(/[’`´]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** Share of the wanted words that were read exactly, wherever they stand. A word that stands there twice has to be read twice. */
export const wordsRead = (wanted: readonly string[], text: string): number => {
  const left = new Map<string, number>();
  text
    .split(/\s+/)
    .map(normalize)
    .forEach((word) => left.set(word, (left.get(word) ?? 0) + 1));
  const words = wanted.map(normalize).filter((word) => word !== '');
  const read = words.filter((word) => {
    const count = left.get(word) ?? 0;
    left.set(word, count - 1);
    return count > 0;
  });
  return words.length > 0 ? read.length / words.length : 1;
};
