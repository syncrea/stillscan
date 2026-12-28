/** Test helper: the scanner's worker, which also counts pictures that nobody closed and tells what it asked for.
 * It can also lose the GPU on demand. */
import { answerOpenPictures } from './open-pictures.testing';
import './scanner.worker';

answerOpenPictures();

const contexts: WebGL2RenderingContext[] = [];
const { getContext } = OffscreenCanvas.prototype;
OffscreenCanvas.prototype.getContext = function (
  this: OffscreenCanvas,
  ...args: Parameters<typeof getContext>
) {
  const context = getContext.apply(this, args);
  if (context instanceof WebGL2RenderingContext) {
    contexts.push(context);
  }
  return context;
} as typeof getContext;
new BroadcastChannel('stillscan-lose-gpu').onmessage = () =>
  contexts.at(-1)?.getExtension('WEBGL_lose_context')?.loseContext();

const channel = new BroadcastChannel('stillscan-requests');
channel.onmessage = ({ data }) => {
  if (data === 'list') {
    channel.postMessage(
      (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter(({ initiatorType }) => initiatorType === 'fetch')
        .map(({ name }) => name),
    );
  }
};
