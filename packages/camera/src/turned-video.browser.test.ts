/// <reference types="vite/client" />
import {
  copyToBitmap,
  createPlaneReader,
  shrinkPlanes,
  type Frame,
} from '@stillscan/core';
import { browserEnvironment } from './environment';
import { createTurnFinder } from './turn-finder';
import { createVideoSource } from './video-source';
import videoFile from './page-on-table.testing.mp4?url';

/*
 * A video file that has to be turned to be shown, as a phone writes it. It
 * does to WebKit on Linux what the camera does on an iPhone: the element
 * shows it upright, and `new VideoFrame(video)` is on its side without a word
 * about it. Chromium turns its frames itself and says so.
 *
 * The file is a drawn sheet on a table, 320 x 240, made with ffmpeg:
 *   -f lavfi -i "color=0x5a4632:size=320x240:rate=10:duration=2,drawbox=..."
 *   -c:v libx264 -pix_fmt yuv420p
 */

const isWebKit = navigator.vendor.startsWith('Apple');

/** Writes how a track is to be turned into its header: a matrix of 9 numbers, 40 bytes into it. */
const turnFile = (file: ArrayBuffer, degrees: number): Blob => {
  const bytes = new Uint8Array(file.slice(0));
  const name = [...'tkhd'].map((letter) => letter.charCodeAt(0));
  const start = bytes.findIndex((_, i) =>
    name.every((code, k) => bytes[i + k] === code),
  );
  const view = new DataView(bytes.buffer, start + 44);
  const [cos, sin] = [
    Math.round(Math.cos((degrees * Math.PI) / 180)),
    Math.round(Math.sin((degrees * Math.PI) / 180)),
  ];
  const ONE = 0x10000;
  [cos, sin, 0, -sin, cos].forEach((value, i) =>
    view.setInt32(i * 4, value * ONE),
  );
  return new Blob([bytes], { type: 'video/mp4' });
};

/** Brightness of a picture, very small. */
const lookAt = (picture: CanvasImageSource): readonly number[] => {
  const context = new OffscreenCanvas(24, 24).getContext('2d');
  context?.drawImage(picture, 0, 0, 24, 24);
  const data = context?.getImageData(0, 0, 24, 24).data ?? [];
  return Array.from({ length: 24 * 24 }, (_, i) => data[i * 4 + 1]);
};

/** The mean difference of two pictures, in steps of brightness. */
const differenceOf = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

describe.each([0, 90, 180, 270])(
  'a video that is stored turned by %i degrees',
  (degrees) => {
    let video: HTMLVideoElement;
    let url: string;
    beforeEach(async () => {
      const file = await (await fetch(videoFile)).arrayBuffer();
      url = URL.createObjectURL(turnFile(file, degrees));
      video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.src = url;
      document.body.append(video);
      await video.play();
    });
    afterEach(() => {
      video.remove();
      URL.revokeObjectURL(url);
    });

    it('gives upright frames', async () => {
      const environment = browserEnvironment();
      const turns = createTurnFinder(environment);
      const source = createVideoSource({
        video,
        environment,
        turns,
        currentRun: () => new AbortController().signal,
      });
      const frame = await new Promise<Frame>((resolve) => {
        const stop = source.watch({
          onFrame: (next) => {
            stop();
            resolve(next);
          },
        });
      });
      const { content, width, height } = frame;
      expect([width, height]).toEqual([video.videoWidth, video.videoHeight]);
      expect(content.type).toBe('video-frame');
      if (content.type !== 'video-frame') {
        return;
      }
      // The point of the test: without this the file would prove nothing.
      expect(content.turn).toBe(
        isWebKit && degrees !== 0 ? degrees : undefined,
      );
      if (isWebKit) {
        expect(turns.latest()?.otherDifference).toBeGreaterThan(20);
      }

      // At full size first, like the copies, because each way to shrink is another.
      const full = new OffscreenCanvas(width, height);
      full.getContext('2d')?.drawImage(video, 0, 0);
      const shown = lookAt(full);
      const area = { x: 0, y: 0, width, height };
      const copy = await copyToBitmap({ content, width, height }, area);
      expect(differenceOf(lookAt(copy), shown)).toBeLessThan(3);

      const planes = await createPlaneReader()(frame, area);
      // Whether WebKit on Linux has planes for this file depends on the video
      // decoder of the machine. iPhones have them.
      if (!isWebKit) {
        expect(planes).toBeDefined();
      }
      if (planes) {
        const { data, ...size } = shrinkPlanes(planes, area);
        const picture = await createImageBitmap(
          new ImageData(
            data as Uint8ClampedArray<ArrayBuffer>,
            size.width,
            size.height,
          ),
        );
        expect(differenceOf(lookAt(picture), shown)).toBeLessThan(3);
      }
      frame.close();
    });
  },
);
