import {
  addressWith,
  hasOwnModel,
  OWN_MODEL_FILE,
  toModelChoice,
} from './model-choice';

describe('the choice of the model', () => {
  it('is DocAligner unless the address asks for our own', () => {
    expect(toModelChoice('own')).toBe('own');
    expect(toModelChoice(null)).toBe('docaligner');
    expect(toModelChoice('../x')).toBe('docaligner');
  });

  it('stays in the address, next to what else is there', () => {
    const own = addressWith('https://lab/scanner.html?a=1', 'own');
    expect(own).toBe('https://lab/scanner.html?a=1&model=own');
    expect(addressWith(own, 'docaligner')).toBe('https://lab/scanner.html?a=1');
  });

  it('knows whether the file is there, also when the server does not answer', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch');
    fetching.mockResolvedValueOnce(Response.json(['a.onnx', OWN_MODEL_FILE]));
    expect(await hasOwnModel()).toBe(true);
    fetching.mockResolvedValueOnce(Response.json(['a.onnx']));
    expect(await hasOwnModel()).toBe(false);
    fetching.mockRejectedValueOnce(new Error('offline'));
    expect(await hasOwnModel()).toBe(false);
    fetching.mockRestore();
  });
});
