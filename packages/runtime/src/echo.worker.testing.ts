/** Test helper: a worker that measures and returns frames. */
import { createFrame, succeed, type Frame, type Result } from '@stillscan/core';
import { serveOperations } from './serve';

const handlers = {
  /** Mean of the red channel, and the same picture as a new frame. */
  measure: async ({
    frame,
  }: {
    readonly frame: Frame;
  }): Promise<Result<{ readonly red: number; readonly frame: Frame }>> => {
    const { width, height, content } = frame;
    const context = new OffscreenCanvas(width, height).getContext('2d');
    if (!context || content.type === 'pixels') {
      throw new Error('unexpected');
    }
    context.drawImage(
      content.type === 'bitmap' ? content.bitmap : content.videoFrame,
      0,
      0,
    );
    const { data } = context.getImageData(0, 0, width, height);
    const red = data.reduce((sum, v, i) => (i % 4 ? sum : sum + v), 0);
    const bitmap = await createImageBitmap(context.canvas);
    return succeed({
      red: red / (width * height),
      frame: createFrame({ type: 'bitmap', bitmap }),
    });
  },
  /** Fails outside of any call, like running out of memory would. */
  crash: () =>
    new Promise<Result<undefined>>(() => {
      setTimeout(() => {
        throw new Error('crashed');
      });
    }),
};

export type TestOperations = typeof handlers;

serveOperations(handlers);
