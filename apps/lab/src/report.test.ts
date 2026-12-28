import { formatReport, frameRate, summarize } from './report';

describe('summarize', () => {
  it('takes the middle of odd and even counts, whatever the order', () => {
    expect(summarize([9, 1, 2])).toEqual({
      runs: 3,
      median: 2,
      min: 1,
      max: 9,
    });
    expect(summarize([10, 1, 2, 4]).median).toBe(3);
  });
});

describe('frameRate', () => {
  it('reports dropped frames as the longest gap', () => {
    expect(frameRate([0, 0.05, 0.1, 0.2])).toEqual({
      fps: 15,
      longestGapMs: 100,
    });
    expect(frameRate([1])).toEqual({ fps: 0, longestGapMs: 0 });
  });
});

describe('formatReport', () => {
  it('shows values, lists, timings, failures and skipped steps', () => {
    const text = formatReport([
      {
        name: 'Camera',
        outcome: {
          status: 'ok',
          value: {
            width: 3840,
            cameras: [
              { label: 'back', id: 1 },
              { label: 'front', id: 2 },
            ],
            copy: summarize([1, 2, 3]),
          },
        },
      },
      { name: 'Burst', outcome: { status: 'failed', reason: 'no memory' } },
      { name: 'Model', outcome: { status: 'skipped', reason: 'no file' } },
    ]);
    expect(text).toBe(
      [
        '## Camera',
        'width: 3840',
        'cameras:',
        '  - label: back',
        '    id: 1',
        '  - label: front',
        '    id: 2',
        'copy: 2 ms (1 to 3, 3 runs)',
        '',
        '## Burst',
        'FAILED: no memory',
        '',
        '## Model',
        'SKIPPED: no file',
      ].join('\n'),
    );
  });
});
