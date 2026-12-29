/** Test helper: a scanner in front of a simulated camera. */
import type { ModelDefinition, Result } from '@stillscan/core';
import type { ExposureModel } from '@stillscan/testing';
import { createScanner } from './create-scanner';
import { wasmUrl } from './model.testing';
import type { ScannerDiagnostic, ScannerOptions } from './options';
import type { Scanner, ScannerSnapshot } from './scanner';
import {
  createSimulatedCamera,
  type Scene,
  type SimulatedCamera,
} from './simulated-camera.testing';

/** WebKit on Linux has neither a camera nor WebGL in workers. */
export const canScan = navigator.userAgent.includes('Chrome');

export const valueOf = <T>(result: Result<T>): T => {
  if (!result.success) {
    throw new Error(`${result.error.code}: ${result.error.detail}`);
  }
  return result.value;
};

export interface Bench {
  readonly scanner: Scanner;
  readonly camera: SimulatedCamera;
  readonly video: HTMLVideoElement;
  readonly diagnostics: readonly ScannerDiagnostic[];
  readonly until: (
    isTrue: (snapshot: ScannerSnapshot) => boolean,
    timeout?: number,
  ) => Promise<void>;
  readonly dispose: () => void;
}

export const setUpScanner = (
  model: ModelDefinition,
  scene: Scene,
  options: Partial<ScannerOptions> = {},
  exposure?: ExposureModel,
): Bench => {
  const camera = createSimulatedCamera(scene, 30, exposure);
  const spy = vi
    .spyOn(navigator.mediaDevices, 'getUserMedia')
    .mockImplementation(camera.getUserMedia);
  const video = document.createElement('video');
  document.body.append(video);
  const diagnostics: ScannerDiagnostic[] = [];
  const scanner = createScanner({
    model,
    wasmUrl,
    // The tests must not depend on how fast this computer is.
    memory: 'high',
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    ...options,
  });
  return {
    scanner,
    camera,
    video,
    diagnostics,
    until: (isTrue, timeout = 60_000) =>
      vi.waitFor(
        () => {
          const { snapshot } = scanner;
          if (!isTrue(snapshot)) {
            const pages = snapshot.pages.length;
            throw new Error(
              JSON.stringify([{ ...snapshot, pages }, diagnostics.slice(-3)]),
            );
          }
        },
        { timeout, interval: 20 },
      ),
    dispose: () => {
      scanner.dispose();
      camera.dispose();
      video.remove();
      spy.mockRestore();
    },
  };
};
