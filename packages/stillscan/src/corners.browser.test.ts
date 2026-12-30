import {
  createFrame,
  distance,
  mapQuad,
  type Quad,
  quadToPoints,
  type Result,
  succeed,
} from '@stillscan/core';
import { serveOperations } from '@stillscan/runtime';
import { canScan, valueOf } from './bench.testing';
import { loadModel, wasmUrl } from './model.testing';
import { createScene, type Scene } from './simulated-camera.testing';
import { clock } from './worker/clock';
import { createOperations } from './worker/operations';

const context = { signal: new AbortController().signal };

const farthest = (a: Quad, b: Quad): number => {
  const points = quadToPoints(b);
  return Math.max(...quadToPoints(a).map((p, i) => distance(p, points[i])));
};

/** The page's corners against the true ones, whatever the crop: only their distances from the first one count. */
const shapeError = (found: Quad, truth: Quad): number => {
  const fromFirst = (quad: Quad): Quad =>
    mapQuad(quad, ({ x, y }) => ({
      x: x - quad.topLeft.x,
      y: y - quad.topLeft.y,
    }));
  return farthest(fromFirst(found), fromFirst(truth));
};

// DocAligner puts a corner elsewhere in some crops, which the SDK has to notice.
describe.runIf(canScan).each(['own', 'docaligner'] as const)(
  'the corners of a captured page, with the model %s',
  (name) => {
    let scene: Scene;
    // The worker's functions run on the page as well, only not smoothly.
    const operations = createOperations();

    beforeAll(async () => {
      const channel = new MessageChannel();
      // One worker plays both roles here, so it answers itself.
      const ignore = async (): Promise<Result<undefined>> => succeed(undefined);
      serveOperations(
        {
          findPage: operations.find,
          loading: ignore,
          progress: ignore,
          taken: ignore,
          problem: ignore,
        },
        channel.port2,
      );
      channel.port2.start();
      await operations.connect({
        port: channel.port1,
        replaced: [],
        now: clock(),
        capture: { strategy: 'sharpest', timeLimit: 1 },
        isMemoryLow: false,
        isSlowPhone: false,
        mergesSparingly: false,
        mayMergeFrames: true,
      });
      const model = await loadModel(name);
      valueOf(
        await operations.load(
          {
            model: { ...model, url: new URL(model.url, location.href).href },
            wasmUrl,
          },
          context,
        ),
      );
      scene = createScene({ document: 'form', seed: 5, frameCount: 4 });
    });

    it('are right in every crop, also where the model puts one elsewhere', async () => {
      const { width, height } = scene.size;
      const errors: string[] = [];
      let collectionId = 0;
      for (let i = 0; i < 14; i++) {
        const image = scene.frames[i % scene.frames.length];
        const truth = scene.quads[i % scene.quads.length];
        if (!truth) {
          throw new Error('no page');
        }
        // Live corners as they come, up to 5 pixels off. They decide on the crop:
        // in five of these DocAligner alone puts a corner 260 pixels away.
        const off = (factor: number): number => ((i * factor) % 11) - 5;
        const live = mapQuad(truth, ({ x, y }) => ({
          x: x + off(x > width / 2 ? 7 : 5),
          y: y + off(y > height / 2 ? 3 : 9),
        }));
        collectionId++;
        const frame = createFrame({
          type: 'pixels',
          pixels: {
            format: 'rgba8',
            width,
            height,
            data: image.data.slice() as never,
          },
        });
        await operations.collect({ collectionId, frame, quad: live });
        const page = valueOf(
          await operations.capture(
            {
              collectionId,
              quad: live,
              steps: [],
              shutter: clock(),
              isTaken: true,
            },
            context,
          ),
        );
        const error = shapeError(page.quad, truth);
        if (error > 2) {
          errors.push(
            `${page.source.width} x ${page.source.height}: ${error.toFixed()} px`,
          );
        }
        [page.source, page.straightened, page.image].forEach((made) =>
          made.close(),
        );
      }
      expect(errors).toEqual([]);
    }, 90_000);
  },
);
