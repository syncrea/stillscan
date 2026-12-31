import {
  createFrame,
  type EnhanceStage,
  type EnhancementStep,
  type Frame,
  type Size,
} from '@stillscan/core';
import {
  toHalfFloat,
  type GpuTexture,
  type GraphicsProvider,
  type UniformValue,
} from '@stillscan/graphics';
import { luminance, toEncoded, type LinearColour } from './colour';
import { need, runOnGpu, type GpuWork } from './gpu-work';
import { analysePaper, type PaperAnalysis } from './paper';
import {
  BACKGROUND_ERODE,
  BACKGROUND_FILL,
  BACKGROUND_SHRINK,
  CONTRAST,
  EVEN_LIGHT,
  FINISH,
  GREY,
  SHARPEN,
  THRESHOLD,
  THUMBNAIL,
  WHITE_BALANCE,
} from './shaders';

/** Long side of the thumbnail that the light is measured on. On A4 a pixel is 0.6 mm. */
const THUMBNAIL_SIDE = 512;

/** Full strength brings paper this close to white, so that its grain disappears but faint print does not. */
const WHITE_POINT = 0.985;

/** Darkest value that may become black. Print that is lighter stays grey instead of being crushed. */
const MAX_BLACK_POINT = 0.3;

/** Frames that a full stack has, for scaling with the noise. */
const FULL_STACK = 10;

/**
 * How far the colour channels of the paper may differ and still be made
 * neutral (natural logarithm). A document counts as white, so pale coloured
 * paper becomes white too: it looks the same as white paper in coloured light.
 * Beyond, it is a page printed in a deep colour. Making that white would only
 * bring out the noise.
 */
const CAST = { certain: 1.6, tooMuch: 2.3 };

/** Dark details up to twice this many pixels are measured on a picture scaled down by the shrink factor. */
const BACKGROUND_RADIUS = 5;

/** What the steps know about the page while they change it. */
interface PageState {
  readonly image: GpuTexture;
  /** Colour of well-lit paper in `image`. */
  readonly paper: LinearColour;
}

const longSide = ({ width, height }: Size): number => Math.max(width, height);

const smoothstep = (low: number, high: number, value: number): number => {
  const t = Math.min(Math.max((value - low) / (high - low), 0), 1);
  return t * t * (3 - 2 * t);
};

/** Standard deviation of the noise compared to a single frame. */
const noiseShare = (frameCount: number): number =>
  1 / Math.sqrt(Math.min(Math.max(frameCount, 1), FULL_STACK));

/** Per-channel factors that make the paper neutral at the same brightness. */
const neutralGains = (paper: LinearColour, strength: number): LinearColour => {
  const [r, g, b] = paper.map((v) => Math.log(Math.max(v, 1e-3)));
  const cast = Math.max(r, g, b) - Math.min(r, g, b);
  const trust = 1 - smoothstep(CAST.certain, CAST.tooMuch, cast);
  const level = luminance(paper);
  const gain = (v: number): number =>
    (level / Math.max(v, 1e-3)) ** (strength * trust);
  return [gain(paper[0]), gain(paper[1]), gain(paper[2])];
};

const measurePaper = (
  { graphics, target, free, workFormat }: GpuWork,
  image: GpuTexture,
  smoothing: number,
): PaperAnalysis => {
  const scale = Math.min(1, THUMBNAIL_SIDE / longSide(image));
  const thumbnail = target(
    {
      width: Math.max(1, Math.round(image.width * scale)),
      height: Math.max(1, Math.round(image.height * scale)),
    },
    workFormat,
  );
  graphics.draw(graphics.pass(THUMBNAIL), thumbnail, {
    textures: { u_image: image },
  });
  const { width, height } = thumbnail;
  const data =
    thumbnail.format === 'rgba8'
      ? Float32Array.from(
          need(graphics.readPixels(thumbnail)).data,
          (v) => v / 255,
        )
      : need(graphics.readFloats(thumbnail));
  free(thumbnail);
  return analysePaper(
    // The shader writes square roots, so that eight bits are enough in the dark.
    { width, height, data: data.map((v) => v * v) },
    smoothing * longSide(thumbnail),
  );
};

const uploadLight = (
  gpu: GpuWork,
  { light: { width, height, channels }, paper }: PaperAnalysis,
): GpuTexture => {
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      data[i * 4 + c] = toHalfFloat(paper[c] / channels[c][i]);
    }
    data[i * 4 + 3] = 0x3c00;
  }
  return gpu.upload(
    createFrame({
      type: 'pixels',
      pixels: { format: 'rgba16f', width, height, data },
    }),
  );
};

/**
 * What surrounds the print at every spot: dark details narrower than twice the
 * radius are filled. Worked out on a smaller picture.
 */
const drawBackground = (
  { graphics, target, free, workFormat }: GpuWork,
  image: GpuTexture,
  radius: number,
  u_paper: number,
): GpuTexture => {
  const shrink = Math.max(1, Math.round(radius / BACKGROUND_RADIUS));
  const size = {
    width: Math.ceil(image.width / shrink),
    height: Math.ceil(image.height / shrink),
  };
  const reach = Math.max(1, Math.round(radius / shrink));
  const steps: readonly [string, readonly number[], number][] = [
    [BACKGROUND_FILL, [1, 0], reach],
    [BACKGROUND_FILL, [0, 1], reach],
    // One pixel more, so that the soft border of a field does not count as print.
    [BACKGROUND_ERODE, [1, 0], reach + 1],
    [BACKGROUND_ERODE, [0, 1], reach + 1],
  ];
  const small = target(size, workFormat);
  graphics.draw(graphics.pass(BACKGROUND_SHRINK), small, {
    textures: { u_image: image },
    uniforms: { u_shrink: shrink, u_paper },
  });
  return steps.reduce<GpuTexture>((source, [shader, direction, u_reach]) => {
    const next = target(size, workFormat);
    graphics.draw(graphics.pass(shader), next, {
      textures: { u_image: source },
      uniforms: { u_direction: direction, u_reach },
    });
    free(source);
    return next;
  }, small);
};

/**
 * Makes the stage that runs a list of enhancement steps on a straightened
 * page. Use `enhancementSteps` to get the steps of a preset.
 *
 * It works with half floats where the GPU can and returns `rgba8`, rounded
 * with a dither so that slow gradients do not show bands. Without steps the
 * picture stays as it is.
 */
export const createEnhanceStage =
  (graphics: GraphicsProvider): EnhanceStage =>
  ({ frame, steps, frameCount }, context) =>
    runOnGpu(graphics, context, (gpu): Frame => {
      const { draw, pass, readPixels } = gpu.graphics;
      const source = gpu.upload(frame);
      const smoothing =
        steps.find((step) => step.type === 'even-light')?.radius ?? 0.02;
      // Measured once on the untouched page; the steps keep track of what they change.
      let measured: PaperAnalysis | undefined;
      const analysis = (): PaperAnalysis =>
        (measured ??= measurePaper(gpu, source, smoothing));
      const needsPaper = steps.some(({ type }) =>
        ['even-light', 'white-balance', 'contrast', 'threshold'].includes(type),
      );

      const apply = (
        { image, paper }: PageState,
        shader: string,
        uniforms: Readonly<Record<string, UniformValue>>,
        nextPaper: LinearColour = paper,
        textures: Readonly<Record<string, GpuTexture>> = {},
      ): PageState => {
        const target = gpu.target(image, gpu.workFormat);
        draw(pass(shader), target, {
          textures: { u_image: image, ...textures },
          uniforms,
        });
        gpu.free(image);
        return { image: target, paper: nextPaper };
      };

      const run = (state: PageState, step: EnhancementStep): PageState => {
        switch (step.type) {
          case 'even-light': {
            const light = uploadLight(gpu, analysis());
            const next = apply(
              state,
              EVEN_LIGHT,
              { u_strength: step.strength },
              state.paper,
              { u_gain: light },
            );
            gpu.free(light);
            return next;
          }
          case 'white-balance': {
            const gains = neutralGains(state.paper, step.strength);
            const [r, g, b] = state.paper;
            return apply(state, WHITE_BALANCE, { u_gains: gains }, [
              r * gains[0],
              g * gains[1],
              b * gains[2],
            ]);
          }
          case 'grey': {
            const level = luminance(state.paper);
            return apply(state, GREY, {}, [level, level, level]);
          }
          case 'contrast': {
            const level = luminance(state.paper);
            // The brightest channel becomes white, so coloured paper keeps its hue.
            const paper = toEncoded(Math.max(...state.paper));
            const ink = toEncoded(level * analysis().ink);
            const black =
              step.strength * Math.min(ink, MAX_BLACK_POINT * paper);
            const white =
              1 - step.strength * (1 - Math.max(paper * WHITE_POINT, 0.2));
            return apply(
              state,
              CONTRAST,
              { u_black: black, u_white: white },
              // Later steps only need to know that the paper is close to white.
              [1, 1, 1],
            );
          }
          case 'sharpen': {
            const stack = 1.5 * (1 - noiseShare(frameCount));
            return apply(state, SHARPEN, {
              u_amount: step.strength * (1.2 + 1.2 * stack),
              u_noise: 0.02 * noiseShare(frameCount),
              u_deviation: Math.min(
                Math.max(step.radius * longSide(state.image), 0.5),
                3,
              ),
            });
          }
          case 'threshold': {
            const [r, g, b] = state.paper;
            const u_paper =
              0.5 * toEncoded(luminance(state.paper)) +
              0.5 * toEncoded(Math.min(r, g, b));
            const background = drawBackground(
              gpu,
              state.image,
              Math.max(2, step.radius * longSide(state.image)),
              u_paper,
            );
            const next = apply(
              state,
              THRESHOLD,
              {
                u_paper,
                u_floor: 0.03 + 0.035 * noiseShare(frameCount),
                u_scale: 2 ** (1.5 * step.bias),
                u_reach: Math.min(
                  Math.max(Math.round(0.0012 * longSide(state.image)), 1),
                  6,
                ),
              },
              state.paper,
              { u_background: background },
            );
            gpu.free(background);
            return next;
          }
        }
      };

      const paper = needsPaper ? analysis().paper : ([1, 1, 1] as const);
      const { image } = steps.reduce<PageState>(
        (state, step) => {
          gpu.checkAborted();
          return run(state, step);
        },
        { image: source, paper },
      );
      const target = gpu.target(image, 'rgba8');
      draw(pass(FINISH), target, { textures: { u_image: image } });
      gpu.free(image);
      gpu.checkAborted();
      return createFrame(
        { type: 'pixels', pixels: need(readPixels(target)) },
        { timestamp: frame.timestamp },
      );
    });
