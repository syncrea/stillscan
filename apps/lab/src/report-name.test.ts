import { reportName } from '../server/report-name.mts';

const now = new Date('2026-12-28T10:00:00.000Z');
const phone = 'Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile';

describe('reportName', () => {
  it('tells runs apart by what was asked for and granted', () => {
    expect(
      reportName({ resolution: '1080p', granted: '1080x1920' }, phone, now),
    ).toBe('2026-12-28T10-00-00-000Z-android-asked-1080p-got-1080x1920');
    expect(reportName({ resolution: '4x3' }, phone, now)).toMatch(
      /android-asked-4x3-got-nothing$/,
    );
    expect(reportName({ page: 'scan', resolution: '4k' }, phone, now)).toMatch(
      /Z-scan-android-asked-4k/,
    );
    expect(reportName({ page: 'scanner' }, phone, now)).toMatch(
      /Z-scanner-android/,
    );
    expect(reportName({ page: 'speed' }, phone, now)).toMatch(
      /Z-speed-android/,
    );
    expect(reportName({ page: 'exposure' }, phone, now)).toMatch(
      /Z-exposure-android/,
    );
  });

  it('lets nothing else into the file name', () => {
    const name = reportName(
      { resolution: '../../x', granted: '1x1/../../x' },
      '',
      now,
    );
    expect(name).toBe('2026-12-28T10-00-00-000Z-unknown-got-nothing');
  });
});
