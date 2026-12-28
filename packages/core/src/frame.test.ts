import {
  attachFrame,
  createFrame,
  detachFrame,
  frameByteSize,
  frameTransferables,
  isFrame,
  type FrameContent,
} from './frame';

const pixels = (width: number, height: number): FrameContent => ({
  type: 'pixels',
  pixels: {
    format: 'rgba8',
    width,
    height,
    data: new Uint8ClampedArray(width * height * 4),
  },
});

const bitmap = (close: () => void): FrameContent => ({
  type: 'bitmap',
  bitmap: { width: 40, height: 30, close } as ImageBitmap,
});

describe('frames', () => {
  it('releases its memory once and refuses use afterwards', () => {
    const close = vi.fn();
    const frame = createFrame(bitmap(close));
    frame.close();
    frame.close();
    expect(close).toHaveBeenCalledTimes(1);
    expect(frame.isClosed).toBe(true);
    expect(() => frame.content).toThrow('closed');
  });

  it('moves its content without closing it', () => {
    const close = vi.fn();
    const origin = {
      offset: { x: 5, y: 6 },
      fullSize: { width: 400, height: 300 },
    };
    const frame = createFrame(bitmap(close), { timestamp: 12, origin });
    const received = attachFrame(detachFrame(frame));
    expect(frame.isClosed).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(received).toMatchObject({ width: 40, timestamp: 12, origin });
    received.close();
    expect(close).toHaveBeenCalledTimes(1);
    expect(() => detachFrame(frame)).toThrow('given away');
  });

  it('survives a structured clone with its buffer transferred', () => {
    const message = detachFrame(createFrame(pixels(4, 2)));
    const clone = structuredClone(message, {
      transfer: frameTransferables(message) as ArrayBuffer[],
    });
    const frame = attachFrame(clone);
    expect(isFrame(frame)).toBe(true);
    expect(frameByteSize(frame)).toBe(32);
    expect(
      message.content.type === 'pixels' &&
        message.content.pixels.data.byteLength,
    ).toBe(0);
  });
});
