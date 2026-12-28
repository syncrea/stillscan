import {
  createFrame,
  moveFrame,
  succeed,
  type Frame,
  type Result,
  type StageContext,
} from '@stillscan/core';
import { connect, type Connection } from './client';
import type { Endpoint, Operations } from './protocol';
import { serveOperations } from './serve';

const pixelFrame = (value = 7): Frame =>
  createFrame(
    {
      type: 'pixels',
      pixels: {
        format: 'rgba8',
        width: 1,
        height: 1,
        data: new Uint8ClampedArray(4).fill(value),
      },
    },
    { timestamp: value },
  );

const firstByte = ({ content }: Frame): number | undefined =>
  content.type === 'pixels' ? content.pixels.data[0] : undefined;

const nextTurn = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 20));

describe('worker calls', () => {
  let channel: MessageChannel;
  const received: Frame[] = [];

  const setUp = <T extends Operations>(handlers: T): Connection<T> => {
    channel = new MessageChannel();
    const connection = connect<T>(
      channel.port1 as unknown as Endpoint,
      () => undefined,
    );
    serveOperations(handlers, channel.port2 as unknown as Endpoint);
    channel.port1.start();
    channel.port2.start();
    return connection;
  };

  beforeEach(() => {
    received.length = 0;
  });
  afterEach(() => {
    channel.port1.close();
    channel.port2.close();
  });

  const echo = async ({
    frame,
  }: {
    readonly frame: Frame;
  }): Promise<Result<{ readonly frames: readonly Frame[] }>> => {
    received.push(frame);
    return succeed({ frames: [pixelFrame((firstByte(frame) ?? 0) + 1)] });
  };

  it('moves frames there and back, and closes the borrowed one', async () => {
    const { client, isReady } = setUp({ echo });
    expect(await isReady).toBe(true);
    const frame = pixelFrame(41);
    const result = await client.call('echo', { frame });
    expect(frame.isClosed).toBe(true);
    expect(received[0].timestamp).toBe(41);
    expect(received[0].isClosed).toBe(true);
    expect(result.success && firstByte(result.value.frames[0])).toBe(42);
  });

  it('sends copies when the caller keeps its frames', async () => {
    const { client } = setUp({ echo });
    const frame = pixelFrame(1);
    const result = await client.call('echo', { frame }, { keepFrames: true });
    expect(result.success).toBe(true);
    expect(firstByte(frame)).toBe(1);
  });

  it('passes a port on, so that the worker can call the page', async () => {
    const { client } = setUp({
      ask: async ({
        port,
      }: {
        readonly port: MessagePort;
      }): Promise<Result<number>> => {
        const { client: page } = connect<{
          readonly double: (
            input: { readonly value: number },
            context: StageContext,
          ) => Promise<Result<number>>;
        }>(port as unknown as Endpoint, () => port.close());
        port.start();
        const answer = await page.call('double', { value: 21 });
        page.close();
        return answer as Result<number>;
      },
    });
    const { port1, port2 } = new MessageChannel();
    serveOperations(
      {
        double: async ({ value }: { readonly value: number }) =>
          succeed(value * 2),
      },
      port1 as unknown as Endpoint,
    );
    port1.start();
    expect(
      await client.call('ask', { port: port2 as unknown as MessagePort }),
    ).toEqual({ success: true, value: 42 });
    port1.close();
  });

  it('lets a handler keep a frame by taking it over', async () => {
    const kept: Frame[] = [];
    const { client } = setUp({
      keep: async ({ frame }: { readonly frame: Frame }) => {
        kept.push(moveFrame(frame));
        return succeed(kept.length);
      },
    });
    await client.call('keep', { frame: pixelFrame(3) });
    await nextTurn();
    expect(kept.map(firstByte)).toEqual([3]);
  });

  it('answers an abort at once, tells the handler and drops the late result', async () => {
    let seen: AbortSignal | undefined;
    let finish: () => void = () => undefined;
    const late = pixelFrame(9);
    const { client } = setUp({
      slow: async (input: { readonly frame: Frame }, context: StageContext) => {
        received.push(input.frame);
        seen = context.signal;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return succeed(late);
      },
    });
    const controller = new AbortController();
    const call = client.call(
      'slow',
      { frame: pixelFrame() },
      { signal: controller.signal },
    );
    await nextTurn();
    controller.abort();
    expect(await call).toEqual({ success: false, error: { code: 'aborted' } });
    await nextTurn();
    expect(seen?.aborted).toBe(true);
    finish();
    await nextTurn();
    expect(late.isClosed).toBe(true);
    expect(received[0].isClosed).toBe(true);
  });

  it('closes frames that were given away for a call that never starts', async () => {
    const { client } = setUp({ echo });
    const frame = pixelFrame();
    const result = await client.call(
      'echo',
      { frame },
      { signal: AbortSignal.abort() },
    );
    expect(result).toMatchObject({ error: { code: 'aborted' } });
    expect(frame.isClosed).toBe(true);
  });

  it('rejects when a handler throws, and closes its input', async () => {
    const { client } = setUp({
      broken: async ({ frame }: { readonly frame: Frame }) => {
        received.push(frame);
        throw new Error('a bug');
      },
    });
    await expect(
      client.call('broken', { frame: pixelFrame() }),
    ).rejects.toThrow('a bug');
    await nextTurn();
    expect(received[0].isClosed).toBe(true);
  });

  it('answers everything with worker-failed once the worker broke', async () => {
    const { client, markBroken } = setUp({
      never: () => new Promise<Result<number>>(() => undefined),
    });
    const open = client.call('never', {} as never);
    markBroken('out of memory');
    const failure = {
      success: false,
      error: { code: 'worker-failed', detail: 'out of memory' },
    };
    expect(await open).toEqual(failure);
    expect(await client.call('never', {} as never)).toEqual(failure);
  });
});
