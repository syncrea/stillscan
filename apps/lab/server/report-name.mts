/**
 * The file name of a report: when, on what, what was asked for and what was
 * granted. Anyone in the network can send a report, so only known forms of its
 * values get into the name.
 */
export const reportName = (
  report: {
    readonly page?: unknown;
    readonly resolution?: unknown;
    readonly granted?: unknown;
  },
  userAgent: string,
  now: Date,
): string => {
  const device =
    /Android|iPhone|iPad|Macintosh|Windows|Linux(?!; Android)/.exec(userAgent);
  const resolution = /^(4k|4x3|1080p)$/.exec(String(report.resolution));
  const granted = /^\d{1,5}x\d{1,5}$/.exec(String(report.granted));
  return [
    now.toISOString().replace(/[:.]/g, '-'),
    ...(report.page === 'scan' ||
    report.page === 'scanner' ||
    report.page === 'speed' ||
    report.page === 'exposure'
      ? [report.page]
      : []),
    (device?.[0] ?? 'unknown').toLowerCase(),
    ...(resolution ? [`asked-${resolution[0]}`] : []),
    `got-${granted?.[0] ?? 'nothing'}`,
  ].join('-');
};
