import type { PageInfo, ScannerDiagnostic } from '@syncrea/stillscan';
import { formatPageFacts, pageFacts } from './page-facts';

const page: Omit<PageInfo, 'source'> = {
  id: 'page-1',
  isDetected: true,
  quad: {
    topLeft: { x: 0, y: 0 },
    topRight: { x: 1, y: 0 },
    bottomRight: { x: 1, y: 1 },
    bottomLeft: { x: 0, y: 1 },
  },
  sourceSize: { width: 2900, height: 4000 },
  proportions: { aspectRatio: 0.7071, format: 'a-series' },
  rotation: 0,
  size: { width: 2800, height: 3960 },
  enhancement: { preset: 'colour' },
};
const granted = { width: 3072, height: 4080 };

describe('pageFacts', () => {
  it('finds the measurements of the capture that made the page', () => {
    const origin = {
      strategy: 'stacked',
      frameCount: 6,
      stopReason: 'target-reached',
      noise: 0.0028,
    } as const;
    const capture = (total: number, of: typeof origin): ScannerDiagnostic => ({
      type: 'capture',
      trigger: 'auto',
      origin: of,
      framesSeen: 9,
      timeline: [],
      light: { exposureMode: 'automatic' },
      taken: 700,
      total,
      steps: { collect: 700 },
    });
    const facts = pageFacts(
      {
        info: { ...page, source: { type: 'camera', capture: origin } },
        granted,
        byteSize: 1_500_000,
      },
      [capture(1, { ...origin }), capture(1234.4, origin)],
    );
    expect(facts).toMatchObject({
      'Camera granted': '3072 x 4080',
      'Frames used': '6',
      Noise: '0.0028',
      'Shutter to page': '1234 ms',
      File: '1.50 MB',
    });
    expect(formatPageFacts([facts])).toContain('## Page 1\nCamera granted:');
  });

  it('says why a page is a single frame', () => {
    const info: PageInfo = {
      ...page,
      source: {
        type: 'camera',
        capture: {
          strategy: 'sharpest',
          frameCount: 1,
          stopReason: 'time-up',
          reason: 'too-few-sharp',
        },
      },
    };
    expect(pageFacts({ info, byteSize: 1 }, [])).toMatchObject({
      'Camera granted': 'unknown',
      'Fell back because': 'too-few-sharp',
    });
  });

  it('knows no camera for a photo', () => {
    const facts = pageFacts(
      { info: { ...page, source: { type: 'import' } }, byteSize: 1 },
      [],
    );
    expect(facts).toMatchObject({ Origin: 'photo' });
    expect(facts).not.toHaveProperty('Camera granted');
  });
});
