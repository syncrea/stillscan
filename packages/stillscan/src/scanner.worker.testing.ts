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
/** Takes the newest context away, at once or after so many more draws. */
let drawsLeft = Infinity;
const loseContext = (): void =>
  contexts.at(-1)?.getExtension('WEBGL_lose_context')?.loseContext();
new BroadcastChannel('stillscan-lose-gpu').onmessage = ({ data }) => {
  if (typeof data === 'number') {
    drawsLeft = data;
  } else {
    loseContext();
  }
};
const { drawArrays, texImage2D } = WebGL2RenderingContext.prototype;
WebGL2RenderingContext.prototype.drawArrays = function (
  this: WebGL2RenderingContext,
  ...args: Parameters<typeof drawArrays>
) {
  if (drawsLeft-- === 0) {
    loseContext();
  }
  drawArrays.apply(this, args);
};

/** Bitmaps turn black, as when the process that holds them has ended. */
let areBitmapsEmpty = false;
new BroadcastChannel('stillscan-empty-bitmaps').onmessage = ({ data }) => {
  areBitmapsEmpty = data as boolean;
};
WebGL2RenderingContext.prototype.texImage2D = function (
  this: WebGL2RenderingContext,
  ...args: unknown[]
) {
  const source = args.at(-1);
  const content =
    areBitmapsEmpty && source instanceof ImageBitmap
      ? new ImageData(source.width, source.height)
      : source;
  (texImage2D as (...all: unknown[]) => void).apply(this, [
    ...args.slice(0, -1),
    content,
  ]);
} as typeof texImage2D;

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
