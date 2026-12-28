import {
  addressWithExposure,
  exposureOptions,
  toExposureChoice,
} from './exposure-choice';

describe('the choice of the longest exposure', () => {
  it('is 10 ms unless the address says something else', () => {
    expect(exposureOptions(toExposureChoice(null))).toEqual({
      maxExposureTime: 10,
    });
    expect(exposureOptions(toExposureChoice('5'))).toEqual({
      maxExposureTime: 5,
    });
    expect(exposureOptions(toExposureChoice('off'))).toEqual({});
    expect(toExposureChoice('-1')).toBe('10');
  });

  it('stays in the address, next to the model', () => {
    const own = 'https://lab/scanner.html?model=own';
    const off = addressWithExposure(own, 'off');
    expect(off).toBe(`${own}&exposure=off`);
    expect(addressWithExposure(off, '10')).toBe(own);
  });
});
