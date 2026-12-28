import {
  createPretendCamera,
  type PretendCamera,
  type PretendOptions,
} from './exposure-camera.testing';
import { measureExposure, type ExposureReport } from './exposure-measure';
import { formatReport } from './report';

/** WebKit on Linux has no camera, and nothing to pretend with. */
const canMeasure = navigator.userAgent.includes('Chrome');

describe.runIf(canMeasure)('measuring the exposure', () => {
  let camera: PretendCamera;
  let video: HTMLVideoElement;

  afterEach(() => {
    camera.dispose();
    video.remove();
  });

  const measure = async (
    options: PretendOptions,
    {
      signal = new AbortController().signal,
      onStep,
    }: {
      readonly signal?: AbortSignal;
      readonly onStep?: (text: string) => void;
    } = {},
  ): Promise<ExposureReport & { readonly report: string }> => {
    camera = createPretendCamera(options);
    video = document.createElement('video');
    video.muted = true;
    video.srcObject = camera.stream;
    document.body.append(video);
    await video.play();
    const result = await measureExposure({
      track: camera.track,
      video,
      signal,
      onEntries: () => undefined,
      onStep: (text) => {
        camera.setMoving(text.includes('Now move'));
        onStep?.(text);
      },
    });
    return { ...result, report: formatReport(result.entries) };
  };

  /** The section of the report whose title starts like this. */
  const section = (report: string, title: string): string =>
    report.split('\n\n').find((part) => part.startsWith(`## ${title}`)) ?? '';
  const number = (text: string, name: string): number =>
    Number(new RegExp(`${name}: ([\\d.]+)`).exec(text)?.[1]);
  const automatic = { mode: 'continuous', compensation: 0 };

  it('finds the brightness, the delay, the blur and the stripes', async () => {
    const { verdict, text, report } = await measure({ behaviour: 'works' });
    expect(verdict).toBe('works');
    expect(report).not.toContain('FAILED');
    expect(report).not.toContain('SKIPPED');
    expect(text).toContain('back in automatic mode');
    expect(section(report, 'Back to automatic\n')).toContain('visible after');
    expect(report).toMatch(/visible after \d+ ms, \d+ frames/);
    for (const time of ['33', '20', '10', '8.3', '5', '2.5']) {
      const light = /light (\d+) %/.exec(section(report, `Still: ${time} ms`));
      expect(Number(light?.[1])).toBeGreaterThan(75);
      expect(Number(light?.[1])).toBeLessThan(130);
    }
    expect(
      number(section(report, 'Moving: 10 ms'), 'sharpness'),
    ).toBeGreaterThan(
      1.2 * number(section(report, 'Moving: 33 ms'), 'sharpness'),
    );
    expect(
      number(section(report, 'Still: 5 ms'), 'stripesAlongHeight'),
    ).toBeGreaterThan(
      2 * number(section(report, 'Still: 10 ms'), 'stripesAlongHeight'),
    );
    await vi.waitFor(() => expect(camera.state()).toMatchObject(automatic));
  }, 90_000);

  it('says so when the camera takes the settings without an effect', async () => {
    const { verdict, report } = await measure({ behaviour: 'ignores' });
    expect(verdict).toBe('has no effect');
    expect(report).toContain('Given growing');
    expect(report).not.toContain('## Still');
  }, 60_000);

  it('says so when nothing is offered', async () => {
    const { verdict, text } = await measure({ behaviour: 'lacks' });
    expect(verdict).toBe('not offered');
    expect(text).toContain('exposureTime');
  });

  it('takes one setting at a time, and goes back to automatic when it is stopped', async () => {
    const controller = new AbortController();
    const { verdict, report } = await measure(
      { behaviour: 'one at a time' },
      {
        signal: controller.signal,
        onStep: (text) => {
          if (text.includes('Measuring 20 ms')) {
            expect(camera.state().mode).toBe('manual');
            controller.abort(new Error('left'));
          }
        },
      },
    );
    expect(section(report, 'Do the settings work? Given together')).toContain(
      'FAILED',
    );
    expect(section(report, 'Do the settings work? Given one by one')).toContain(
      'followsIso: yes',
    );
    expect(verdict).toBe('stopped');
    await vi.waitFor(() => expect(camera.state()).toMatchObject(automatic));
  }, 60_000);
});
