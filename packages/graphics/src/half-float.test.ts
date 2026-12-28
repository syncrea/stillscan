import { fromHalfFloat, toHalfFloat } from './half-float';

describe('half floats', () => {
  it('matches the known bit patterns', () => {
    expect(toHalfFloat(0)).toBe(0);
    expect(toHalfFloat(1)).toBe(0x3c00);
    expect(toHalfFloat(-2)).toBe(0xc000);
    expect(toHalfFloat(0.333251953125)).toBe(0x3555);
    expect(toHalfFloat(65504)).toBe(0x7bff);
    expect(toHalfFloat(65520)).toBe(0x7c00);
    expect(toHalfFloat(2 ** -24)).toBe(1);
    expect(toHalfFloat(NaN)).toBe(0x7e00);
  });

  it('brings every finite half float back unchanged', () => {
    const changed = Array.from({ length: 0x7c00 }, (_, bits) => bits).filter(
      (bits) => toHalfFloat(fromHalfFloat(bits)) !== bits,
    );
    expect(changed).toEqual([]);
  });
});
