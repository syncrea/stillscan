/** Finds out whether a page can limit the exposure time of this phone. One tap, less than a minute, numbers only. */
import { backToAutomatic } from '@stillscan/camera/exposure';
import { describeCamera, openCamera } from './camera';
import { measureExposure, type ExposureReport } from './exposure-measure';
import { copyText, describeDevice, element, sendReport } from './page';
import { formatReport, type ReportEntry } from './report';

const video = element<HTMLVideoElement>('video');
const startButton = element<HTMLButtonElement>('start');
const status = element('status');
const verdictLine = element('verdict');
const output = element<HTMLTextAreaElement>('output');

let controller: AbortController | undefined;
let track: MediaStreamTrack | undefined;

const measure = async ({ signal }: AbortController): Promise<void> => {
  let granted: string | undefined;
  let result: ExposureReport = {
    entries: [],
    verdict: 'stopped',
    text: 'Stopped: the camera did not start.',
  };
  let entries: readonly ReportEntry[] = [
    { name: 'Device', outcome: { status: 'ok', value: describeDevice() } },
  ];
  const show = (): void => {
    output.value = formatReport([...entries, ...result.entries]);
  };
  try {
    status.textContent = 'Starting the camera ...';
    const stream = await openCamera(video, undefined, '4x3');
    [track] = stream.getVideoTracks();
    granted = `${video.videoWidth}x${video.videoHeight}`;
    entries = [
      ...entries,
      {
        name: 'Camera',
        outcome: { status: 'ok', value: await describeCamera(stream, video) },
      },
    ];
    result = await measureExposure({
      track,
      video,
      signal,
      onStep: (text) => {
        status.textContent = text;
      },
      onEntries: (soFar) => {
        result = { ...result, entries: soFar };
        show();
      },
    });
  } catch (error) {
    entries = [
      ...entries,
      { name: 'Stopped', outcome: { status: 'failed', reason: String(error) } },
    ];
    result = {
      ...result,
      verdict: 'stopped',
      text: `Stopped: ${String(error)}`,
    };
  } finally {
    track?.stop();
    track = undefined;
    video.srcObject = null;
  }
  verdictLine.textContent = result.text;
  entries = [
    {
      name: 'Verdict',
      outcome: { status: 'ok', value: result.text },
    },
    ...entries,
  ];
  show();
  status.textContent = 'Saving ...';
  status.textContent = `Done, you can put the phone down. ${await sendReport({
    page: 'exposure',
    resolution: '4x3',
    granted,
    verdict: result.verdict,
    entries: [...entries, ...result.entries],
    text: output.value,
  })}`;
};

startButton.addEventListener('click', async () => {
  startButton.disabled = true;
  verdictLine.textContent = '';
  controller = new AbortController();
  try {
    await measure(controller);
  } catch (error) {
    status.textContent = `Stopped: ${String(error)}`;
  } finally {
    startButton.disabled = false;
    startButton.textContent = 'Measure again';
  }
});

const leave = (): void => {
  controller?.abort(new Error('the page was left'));
  // At once as well: a page that goes away may not get to the end of its steps.
  if (track) {
    void backToAutomatic(track);
  }
};
window.addEventListener('pagehide', leave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    leave();
  }
});

element('copy').addEventListener('click', async () => {
  status.textContent = await copyText(output);
});
