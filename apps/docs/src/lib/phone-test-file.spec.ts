import { describe, expect, it } from 'vitest';

import {
  buildResultFile,
  buildResultText,
  resultFileName,
} from './phone-test-file';
import { createStep, recordStep } from './phone-test-recorder';
import {
  describeErrors,
  describeMerging,
  describePhone,
  describeStep,
  readReport,
  REPORT_FORMAT,
  STEP_IDS,
  type CaptureDiagnostic,
  type PhoneTestReport,
} from './phone-test-report';

const capture: CaptureDiagnostic = {
  type: 'capture',
  brightness: { source: 0.45, straightened: 0.44 },
  trigger: 'auto',
  origin: {
    strategy: 'stacked',
    frameCount: 4,
    stopReason: 'time-up',
    noise: 0.004,
  },
  framesSeen: 6,
  light: { noise: 0.02, brightness: 0.9, exposureMode: 'automatic' },
  held: 500,
  taken: 20,
  total: 1400,
  steps: { collect: 5 },
  timeline: [
    { step: 'detect', worker: 'finder', start: -100, duration: 90 },
    { step: 'score', worker: 'maker', start: 0, duration: 9, sharpness: 0.05 },
    { step: 'align', worker: 'maker', start: 10, duration: 40 },
    {
      step: 'align',
      worker: 'maker',
      start: 60,
      duration: 40,
      misalignment: {
        reason: 'too-few-matches',
        features: 100,
        tracked: 10,
        agreeing: 4,
      },
    },
  ],
};

const NASTY = '</script><script>alert(1)</script> & "quotes"';

const report: PhoneTestReport = {
  format: REPORT_FORMAT,
  version: 1,
  createdAt: '2026-12-28T14:05:00.000Z',
  duration: 170,
  site: { build: 'abcdefgh', sdkVersion: '0.1.0', model: 'detector 1' },
  phone: {
    model: NASTY,
    isModelTyped: true,
    system: 'iOS 18.6',
    browser: 'Safari 26.0',
    userAgent: 'test',
    screen: { width: 390, height: 844, pixelRatio: 3 },
  },
  support: {
    isSecure: true,
    hasCameraAccess: true,
    webgl2: true,
    wasm: true,
    wasmSimd: true,
    videoFrame: true,
    offscreenCanvas: true,
    canShareFile: true,
  },
  steps: STEP_IDS.map((id) =>
    id === 'dim'
      ? {
          ...createStep(id),
          outcome: 'done',
          attempts: 2,
          answers: { edges: 'yes' },
          errors: [{ code: 'camera-ended', attempt: 1 }],
          diagnostics: [capture],
        }
      : createStep(id),
  ),
  diagnostics: [],
  remarks: NASTY,
  hasPictures: false,
};

describe('buildResultFile', () => {
  it('can be read again, whatever people write', () => {
    expect(readReport(buildResultFile(report))).toEqual({
      success: true,
      report,
    });
  });

  it('has no script to run and escapes every text', () => {
    const html = buildResultFile(report);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toContain('alert(1)</script>');
    expect(html).not.toMatch(/https?:/);
  });

  it('has pictures only when it is given some', () => {
    expect(buildResultFile(report)).not.toContain('data:image');
    const html = buildResultFile(report, [
      {
        step: 'dim',
        whole: 'data:image/jpeg;base64,AA',
        detail: 'data:image/jpeg;base64,BB',
      },
    ]);
    expect(html).toContain('src="data:image/jpeg;base64,AA"');
    expect(html).toContain('src="data:image/jpeg;base64,BB"');
    expect(readReport(html)).toMatchObject({ report: { hasPictures: true } });
  });
});

it('writes a text that can be read again, with what merging needs', () => {
  const read = readReport(`> Hello\n${buildResultText(report)}\n`);
  if (!read.success) {
    throw new Error(read.error);
  }
  expect(describeStep(read.report.steps[2])).toEqual(
    describeStep(report.steps[2]),
  );
});

it('names the file after the phone and the time', () => {
  const now = new Date(2026, 11, 28, 9, 5);
  const named = (model?: string): string =>
    resultFileName({ phone: { ...report.phone, model } }, now);
  expect(named('iPhone 14 Pro')).toBe(
    'stillscan-test-iphone-14-pro-2026-12-28-0905.html',
  );
  expect(named()).toBe('stillscan-test-ios-18-6-2026-12-28-0905.html');
  expect(named('../..')).toBe('stillscan-test-phone-2026-12-28-0905.html');
});

describe('readReport', () => {
  it.each([
    ['<p>Something else</p>', 'no-report'],
    [buildResultText(report).slice(0, 900), 'damaged'],
    [buildResultFile({ ...report, version: 2 as 1 }), 'unknown-version'],
    [`{"format":"${REPORT_FORMAT}","version":1}`, 'damaged'],
  ])('refuses %s', (content, error) => {
    expect(readReport(content)).toEqual({ success: false, error });
  });
});

it('says in one line what a step found out', () => {
  expect(describeStep(report.steps[2])).toMatchObject({
    Step: 'Dim light',
    Result: 'done, 2 attempts',
    'Edges right': 'yes',
    'Easy to read': '–',
    'Held still': '520 ms',
    'Page ready': '1.4 s',
    Noise: '0.0200 → 0.0040',
    Brightness: '0.90, too bright',
    'From picture to page': '0.45 → 0.44 → –',
    Sharpness: '0.050',
    'Made of': '4 frames, time-up',
    Merging: '1 of 2 fitted, 1 too-few-matches',
  });
  expect(describeMerging([])).toBeUndefined();
  expect(
    describeMerging(
      capture.timeline
        .filter(({ step }) => step === 'align')
        .map((step) => ({
          ...step,
          parts: [
            { x: 0, y: 0, width: 100, height: 200 },
            { x: 50, y: 0, width: 100, height: 200 },
          ],
        })),
    ),
  ).toBe('1 of 2 fitted, 1 too-few-matches, least overlap 50 %');
  expect(describePhone(report)).toMatchObject({ Missing: 'nothing' });
  expect(describeErrors(report)).toEqual([
    'Dim light, attempt 1: camera-ended',
  ]);
});

it('says how the frames lie, and what was lost and opened again', () => {
  expect(describePhone(report)).toMatchObject({
    Frames: '–',
    'Graphics lost': '0',
    'Camera restarts': 'none',
  });
  const [first, ...others] = report.steps;
  const size = { width: 4032, height: 3024 };
  expect(
    describePhone({
      ...report,
      frame: {
        video: { width: 3024, height: 4032 },
        screenAngle: 0,
        times: [0, 0, 0],
        frame: { coded: size, display: size, format: 'NV12' },
      },
      steps: [
        {
          ...first,
          diagnostics: [
            { type: 'graphics-lost', count: 1 },
            { type: 'camera-restarted', reason: 'black-pictures' },
            {
              type: 'frames-turned',
              turn: 90,
              difference: 0.42,
              otherDifference: 31,
            },
          ],
        },
        ...others,
      ],
    }),
  ).toMatchObject({
    Frames:
      'video 3024 × 4032, frame 4032 × 3024, NV12, rotation not told, screen 0°, times 0 0 0 ms',
    'Turn found': '90° (0.4 against 31.0)',
    'Graphics lost': '1',
    'Camera restarts': '1: black-pictures',
  });
});

describe('recordStep', () => {
  it('begins anew with every attempt, but keeps the errors', () => {
    let time = 0;
    const first = recordStep(createStep('lying'), () => time);
    time = 300;
    first.onDiagnostic(capture);
    first.onError({ code: 'camera-ended' });
    const second = recordStep(first.step(), () => time);
    for (const found of [true, false, true]) {
      second.onDiagnostic({
        type: 'detection',
        found,
        milliseconds: 100,
        roundTrip: 150,
      });
    }
    expect(second.step()).toMatchObject({
      attempts: 2,
      diagnostics: [],
      errors: [{ code: 'camera-ended', attempt: 1 }],
      looks: { count: 3, found: 2, milliseconds: 100, roundTrip: 150 },
    });
  });
});
