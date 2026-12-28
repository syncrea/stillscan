/**
 * Test helper: a camera whose track pretends to have exposure settings. It has
 * no imports, so that it can also be put in front of the built page.
 */

export interface PretendOptions {
  /**
   * `works` follows everything, `ignores` takes the settings without an effect,
   * `one at a time` refuses several settings together, `lacks` offers none.
   */
  readonly behaviour: 'works' | 'ignores' | 'one at a time' | 'lacks';
  /** Exposure time in milliseconds times ISO that automatic mode picks. */
  readonly automaticProduct?: number;
  /** How much the lamp flickers at 100 Hz, 0 to 1. */
  readonly lamp?: number;
}

export interface PretendCamera {
  readonly stream: MediaStream;
  readonly track: MediaStreamTrack;
  /** What the camera really does, not what the track says. */
  readonly state: () => {
    readonly mode: string;
    readonly time: number;
    readonly iso: number;
    readonly compensation: number;
  };
  readonly setMoving: (isMoving: boolean) => void;
  readonly dispose: () => void;
}

export const createPretendCamera = ({
  behaviour,
  automaticProduct = 4000,
  lamp = 0.3,
}: PretendOptions): PretendCamera => {
  const [width, height] = [480, 640];
  const makeCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return [canvas, canvas.getContext('2d') as CanvasRenderingContext2D];
  };
  const [paper, paperContext] = makeCanvas();
  // As bright as automatic mode makes it.
  paperContext.fillStyle = '#c8c8c8';
  paperContext.fillRect(0, 0, width, height);
  paperContext.fillStyle = '#202020';
  paperContext.font = '11px sans-serif';
  for (let line = 0; line < 20; line++) {
    paperContext.fillText(
      `Fictional letter, line ${line} of a page that nobody wrote`,
      60,
      90 + line * 24,
    );
  }
  const [grain, grainContext] = makeCanvas();
  const pixels = grainContext.createImageData(width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data.fill(Math.random() * 255, i, i + 3);
    pixels.data[i + 3] = 255;
  }
  grainContext.putImageData(pixels, 0, 0);

  let real = { mode: 'continuous', time: 33, iso: 121, compensation: 0 };
  let isMoving = false;
  const [canvas, context] = makeCanvas();
  const start = performance.now();
  const draw = (): void => {
    const seconds = (performance.now() - start) / 1000;
    const isAutomatic = real.mode === 'continuous';
    const time = isAutomatic ? 33 : real.time;
    const light = isAutomatic
      ? 2 ** real.compensation
      : (real.time * real.iso) / automaticProduct;
    const x = isMoving ? 12 * Math.sin(seconds * 9) : 0;
    // Stored brightness is bent; this is about its inverse.
    context.filter = `brightness(${light ** (1 / 2.4)})${isMoving ? ` blur(${time / 12}px)` : ''}`;
    context.drawImage(paper, x, 0);
    context.filter = 'none';
    context.globalAlpha = Math.min(0.01 * Math.sqrt(real.iso / 100), 0.2);
    context.drawImage(
      grain,
      -Math.random() * width * 0.5,
      -Math.random() * height * 0.5,
      width * 1.5,
      height * 1.5,
    );
    context.globalAlpha = 1;
    // The rows are exposed one after the other, over 20 ms.
    const turns = time / 10;
    const strength =
      lamp * Math.abs(Math.sin(Math.PI * turns) / (Math.PI * turns));
    for (let y = 0; y < height; y += 8) {
      const phase = 2 * Math.PI * 100 * (seconds + (y / height) * 0.02);
      context.fillStyle = `rgba(0, 0, 0, ${(strength * (1 + Math.sin(phase))) / 4})`;
      context.fillRect(0, y, width, 8);
    }
  };
  draw();
  const timer = setInterval(draw, 1000 / 30);

  const stream = canvas.captureStream(30);
  const [track] = stream.getVideoTracks();
  const said: Record<string, unknown> = {
    exposureMode: 'continuous',
    exposureTime: 330,
    iso: 100,
    exposureCompensation: 0,
  };
  if (behaviour !== 'lacks') {
    const getSettings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...getSettings(), ...said });
    track.getCapabilities = () =>
      ({
        exposureMode: ['continuous', 'manual'],
        exposureTime: { min: 0.26, max: 160000, step: 1 },
        iso: { min: 21, max: 5333, step: 1 },
        exposureCompensation: { min: -4, max: 4, step: 1 / 6 },
      }) as MediaTrackCapabilities;
    track.applyConstraints = async (constraints) => {
      const [settings] = (constraints?.advanced ??
        []) as unknown as readonly Record<string, unknown>[];
      if (behaviour === 'one at a time' && Object.keys(settings).length > 1) {
        throw new DOMException('one at a time', 'OverconstrainedError');
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
      Object.assign(said, settings);
      if (behaviour !== 'ignores') {
        // Pictures that are under way still have the old exposure.
        setTimeout(() => {
          real = {
            mode: String(said['exposureMode']),
            time: Number(said['exposureTime']) / 10,
            iso: Number(said['iso']),
            compensation: Number(said['exposureCompensation']),
          };
        }, 120);
      }
    };
  }
  return {
    stream,
    track,
    state: () => real,
    setMoving: (next) => {
      isMoving = next;
    },
    dispose: () => {
      clearInterval(timer);
      track.stop();
    },
  };
};
