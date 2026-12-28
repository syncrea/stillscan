import { wordsRead } from './words';

describe('wordsRead', () => {
  it('counts each word as often as it stands there', () => {
    expect(wordsRead(['a1', 'a1', 'b2', 'c3'], 'a1 b2 x')).toBe(0.5);
  });

  it('ignores case, places and punctuation around a word, but no digit', () => {
    expect(wordsRead(['Total', "2'650.05"], 'total: (2’650.05)')).toBe(1);
    expect(wordsRead(['31.50'], '31.60')).toBe(0);
  });
});
