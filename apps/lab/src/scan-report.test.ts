import { describeLight, formatScanReport } from './scan-report';

describe('formatScanReport', () => {
  it('works before anything happened', () => {
    const text = formatScanReport({
      device: 'a phone',
      diagnostics: [],
      errors: [],
    });
    expect(text).toContain('granted: nothing');
    expect(text).not.toContain('## Errors');
  });

  it('lists what was measured and what went wrong', () => {
    const text = formatScanReport({
      device: 'a phone',
      model: 'our own model',
      exposureLimit: '10 ms',
      requested: '4x3',
      granted: { width: 3072, height: 4080 },
      diagnostics: [
        {
          type: 'model-loaded',
          milliseconds: 2100,
          modelFile: { milliseconds: 300, bytes: 2_400_000, transferred: 0 },
          wasmFile: {
            milliseconds: 1500,
            bytes: 14_800_000,
            transferred: 3_800_000,
          },
          compile: 250,
          session: 120,
          firstRun: 230,
        },
        { type: 'detection', found: true, milliseconds: 150, roundTrip: 170 },
        {
          type: 'capture',
          trigger: 'auto',
          origin: {
            strategy: 'stacked',
            frameCount: 6,
            stopReason: 'target-reached',
            noise: 0.0028,
          },
          framesSeen: 9,
          timeline: [
            {
              step: 'score',
              worker: 'maker',
              start: -120.4,
              duration: 35.2,
              sharpness: 0.4212,
              noise: 0.0154,
            },
            { step: 'align', worker: 'maker', start: 10, duration: 25 },
            { step: 'merge', worker: 'maker', start: 40, duration: 410 },
            {
              step: 'align',
              worker: 'maker',
              start: 450,
              duration: 90,
              misalignment: {
                reason: 'error-too-large',
                features: 400,
                tracked: 131,
                agreeing: 75,
                residual: 1.234,
                uncertainty: 0.5,
                moved: 310.4,
              },
            },
          ],
          light: {
            noise: 0.0154,
            brightness: 0.31,
            exposureMode: 'manual',
            exposureTime: 10,
            iso: 912.4,
            isConfirmed: true,
          },
          held: 480,
          taken: 712.3,
          total: 1234.4,
          steps: { collect: 700, detect: 150, rectify: 200, enhance: 180 },
        },
        {
          type: 'exposure',
          mode: 'manual',
          exposureTime: 20,
          iso: 1500,
          light: 0.334,
        },
        { type: 'exposure', mode: 'automatic' },
        {
          type: 'exposure-given-up',
          reason: 'refused',
          detail: 'OverconstrainedError',
        },
        { type: 'problem', step: 'align', detail: 'too dark' },
      ],
      errors: ['Camera: camera-ended'],
    });
    expect(text).toContain('model: our own model');
    expect(text).toContain('modelFile: 300 ms, 2.4 MB, from the cache');
    expect(text).toContain(
      'wasmFile: 1500 ms, 14.8 MB, 3.8 MB over the network',
    );
    expect(text).toContain('compileRuntime: 250 ms');
    expect(text).toContain('shutterToPictureTaken: 712 ms');
    expect(text).toContain('shutterToPage: 1234 ms');
    expect(text).toContain('framesUsed: 6 of 9 looked at');
    expect(text).toContain('stillToShutter: 480 ms');
    expect(text).toContain('stillToPictureTaken: 1192 ms');
    expect(text).toContain('exposureLimit: 10 ms');
    expect(text).toContain('exposure: 10.0 ms at ISO 912');
    expect(text).toContain(
      '- Capture 1: 10.0 ms at ISO 912, brightness 0.31\n',
    );
    expect(text).toContain('pictureFollowsExposure: yes');
    expect(text).toContain(
      '20.0 ms at ISO 1500, because the light was 33 % of the wanted light',
    );
    expect(text).toContain('- automatic, unknown');
    expect(text).toContain('givenUp: refused: OverconstrainedError');
    expect(text).toContain(
      '-120 ms: score 35 ms (maker), sharpness 0.421, noise 0.0154',
    );
    expect(text).toContain('40 ms: merge 410 ms (maker)');
    expect(text).toContain('merging: 1 of 2 frames fitted, 1 error-too-large');
    expect(text).toContain(
      '450 ms: align 90 ms (maker), not merged: error-too-large, 400 places, 131 found again, 75 agree, off by 1.23 px, uncertain by 0.50 px, page moved 310 px',
    );
    expect(text).toContain('pageFound: 1 of 1');
    expect(text).toContain('- align: too dark');
    expect(text).toContain('- Camera: camera-ended');
  });
});

it('says which page is too bright', () => {
  expect(
    describeLight({
      brightness: 0.86,
      exposureMode: 'manual',
      exposureTime: 30,
      iso: 1450,
    }),
  ).toBe('30.0 ms at ISO 1450, brightness 0.86, too bright');
  expect(describeLight({ brightness: 0.85, exposureMode: 'automatic' })).toBe(
    'automatic, unknown, brightness 0.85',
  );
});
