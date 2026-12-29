/** Asks the browser about the phone. No name, no place, no camera names. */
import type {
  CameraFacts,
  FrameFacts,
  PhoneFacts,
  SupportFacts,
} from '../lib/phone-test-report';
import {
  describeBrowser,
  describeSystem,
  findPhoneKind,
  findSurroundingApp,
} from '../lib/phone';

interface ChromiumNavigator {
  readonly deviceMemory?: number;
  readonly userAgentData?: {
    readonly getHighEntropyValues: (hints: readonly string[]) => Promise<{
      readonly model?: string;
      readonly platformVersion?: string;
    }>;
  };
}

/** The smallest module with a SIMD instruction. */
const SIMD_MODULE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11,
]);

export const readPhone = async (): Promise<PhoneFacts> => {
  const { userAgent, maxTouchPoints, hardwareConcurrency } = navigator;
  const { deviceMemory, userAgentData } = navigator as ChromiumNavigator;
  const more = await userAgentData
    ?.getHighEntropyValues(['model', 'platformVersion'])
    .catch(() => undefined);
  const kind = findPhoneKind(userAgent, maxTouchPoints);
  const insideApp = findSurroundingApp(userAgent);
  return {
    ...(more?.model && { model: more.model }),
    isModelTyped: false,
    system: describeSystem(
      kind,
      userAgent,
      kind === 'Android' ? more?.platformVersion : undefined,
    ),
    browser: describeBrowser(userAgent),
    ...(insideApp && { insideApp }),
    userAgent,
    ...(hardwareConcurrency && { cores: hardwareConcurrency }),
    ...(deviceMemory && { memoryGigabytes: deviceMemory }),
    screen: {
      width: screen.width,
      height: screen.height,
      pixelRatio: devicePixelRatio,
    },
  };
};

const readGraphics = (): Pick<
  SupportFacts,
  'webgl2' | 'graphics' | 'graphicsLimits'
> => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) {
    return { webgl2: false };
  }
  const names = gl.getExtension('WEBGL_debug_renderer_info');
  const graphics: unknown = names
    ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL)
    : gl.getParameter(gl.RENDERER);
  const graphicsLimits = {
    texture: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
    renderbuffer: Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
  };
  // Phones allow only a few contexts, and the scanner needs them.
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return {
    webgl2: true,
    graphicsLimits,
    ...(graphics ? { graphics: String(graphics) } : {}),
  };
};

/** Whether this file can be handed to another app. The browser may still refuse when it comes to it. */
export const canShare = (file: File): boolean => {
  try {
    return navigator.canShare?.({ files: [file] }) ?? false;
  } catch {
    return false;
  }
};

export const readSupport = (): SupportFacts => {
  const hasWasm = typeof WebAssembly === 'object';
  return {
    isSecure: isSecureContext,
    hasCameraAccess: Boolean(navigator.mediaDevices?.getUserMedia),
    ...readGraphics(),
    wasm: hasWasm,
    wasmSimd: hasWasm && WebAssembly.validate(SIMD_MODULE),
    videoFrame: 'VideoFrame' in globalThis,
    offscreenCanvas: 'OffscreenCanvas' in globalThis,
    canShareFile: canShare(new File([''], 'test.html', { type: 'text/html' })),
  };
};

/** Only these leave the browser's answer: the others hold ids that tell people apart. */
const CAMERA_FIELDS = [
  'width',
  'height',
  'frameRate',
  'aspectRatio',
  'facingMode',
  'resizeMode',
  'zoom',
  'torch',
  'focusMode',
  'exposureMode',
  'exposureTime',
  'iso',
  'exposureCompensation',
] as const;

const pick = (facts: object): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    CAMERA_FIELDS.flatMap((name) => {
      const value = (facts as Readonly<Record<string, unknown>>)[name];
      return value === undefined ? [] : [[name, value]];
    }),
  );

/** The first video inside an element, also in the shadow trees of components. */
export const findVideo = (root: ParentNode): HTMLVideoElement | undefined => {
  for (const element of root.querySelectorAll('*')) {
    const found =
      element instanceof HTMLVideoElement
        ? element
        : element.shadowRoot && findVideo(element.shadowRoot);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/** What the camera behind this video element offers. */
export const readCamera = ({
  srcObject,
}: HTMLVideoElement): CameraFacts | undefined => {
  const track =
    srcObject instanceof MediaStream
      ? srcObject.getVideoTracks().at(0)
      : undefined;
  return (
    track && {
      settings: pick(track.getSettings()),
      capabilities: pick(track.getCapabilities?.() ?? {}),
    }
  );
};

const readFrame = (video: HTMLVideoElement): FrameFacts['frame'] => {
  let frame: VideoFrame | undefined;
  try {
    frame = new VideoFrame(video);
    const { rotation } = frame as { readonly rotation?: number };
    return {
      coded: { width: frame.codedWidth, height: frame.codedHeight },
      display: { width: frame.displayWidth, height: frame.displayHeight },
      format: frame.format,
      ...(rotation !== undefined && { rotation }),
    };
  } catch {
    // No VideoFrame, or no picture yet.
    return undefined;
  } finally {
    frame?.close();
  }
};

/** How the pictures of the running camera lie. */
export const readFrameFacts = (video: HTMLVideoElement): FrameFacts => {
  const frame = readFrame(video);
  const orientation = screen.orientation as ScreenOrientation | undefined;
  return {
    video: { width: video.videoWidth, height: video.videoHeight },
    ...(orientation && {
      screenAngle: orientation.angle,
      screenType: orientation.type,
    }),
    ...(frame && { frame }),
  };
};

/** The times the browser tells for the next three pictures. */
export const readFrameTimes = async (
  video: HTMLVideoElement,
): Promise<readonly number[]> => {
  const next = (): Promise<number> =>
    new Promise((resolve) => {
      video.requestVideoFrameCallback((_, { mediaTime }) =>
        resolve(Math.round(mediaTime * 1000)),
      );
    });
  return [await next(), await next(), await next()];
};

/** JavaScript's own memory. Only Chromium tells, and pictures are not in it. */
export const readHeap = (): number | undefined => {
  const { memory } = performance as {
    readonly memory?: { readonly usedJSHeapSize: number };
  };
  return memory && Math.round(memory.usedJSHeapSize / 1e6);
};
