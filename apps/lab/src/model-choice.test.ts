import { addressWith, modelFor, toModelChoice } from './model-choice';

describe('the choice of the model', () => {
  it('is our own unless the address asks for DocAligner', () => {
    expect(toModelChoice('docaligner')).toBe('docaligner');
    expect(toModelChoice('own')).toBe('own');
    expect(toModelChoice(null)).toBe('own');
    expect(toModelChoice('../x')).toBe('own');
  });

  it('stays in the address, next to what else is there', () => {
    const other = addressWith('https://lab/scanner.html?a=1', 'docaligner');
    expect(other).toBe('https://lab/scanner.html?a=1&model=docaligner');
    expect(addressWith(other, 'own')).toBe('https://lab/scanner.html?a=1');
  });

  it('gives each choice its own model', () => {
    expect(modelFor('own').name).not.toBe(modelFor('docaligner').name);
  });
});
