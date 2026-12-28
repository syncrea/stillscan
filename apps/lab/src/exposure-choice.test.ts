import {
  addressWithExposure,
  exposureOptions,
  toExposureChoice,
} from './exposure-choice';

describe('the choice of the longest exposure', () => {
  it('is off unless the address says something else', () => {
    expect(exposureOptions(toExposureChoice(null))).toEqual({});
    expect(exposureOptions(toExposureChoice('10'))).toEqual({
      maxExposureTime: 10,
    });
    expect(exposureOptions(toExposureChoice('5'))).toEqual({
      maxExposureTime: 5,
    });
    expect(exposureOptions(toExposureChoice('off'))).toEqual({});
    expect(toExposureChoice('-1')).toBe('off');
  });

  it('stays in the address, next to the model', () => {
    const own = 'https://lab/scanner.html?model=own';
    const limited = addressWithExposure(own, '10');
    expect(limited).toBe(`${own}&exposure=10`);
    expect(addressWithExposure(limited, 'off')).toBe(own);
  });
});
