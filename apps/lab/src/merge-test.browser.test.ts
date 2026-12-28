/** The forced merge of the speed page with the real SDK in good light. Only the camera is simulated. */
import { docaligner } from '@syncrea/stillscan-model-docaligner';
import wasmFile from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { runMergeTest } from './merge-test';
import { describeMerging } from './scan-report';
import { loadSimulation } from './simulation.testing';

describe.runIf(navigator.userAgent.includes('Chrome'))('runMergeTest', () => {
  it('merges although one frame would do, and tells how many fitted', async () => {
    const { createScene, createSimulatedCamera } = await loadSimulation();
    const camera = createSimulatedCamera(
      createScene({ document: 'form', tilt: { x: 8, y: 6 } }),
    );
    vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockImplementation(
      camera.getUserMedia,
    );
    const video = document.createElement('video');
    video.muted = true;
    document.body.append(video);
    const steps: string[] = [];
    try {
      const { capture, granted } = await runMergeTest(
        video,
        { model: docaligner(), wasmUrl: new URL(wasmFile, location.href) },
        (step) => steps.push(step),
      );
      expect(granted).toEqual({ width: 1080, height: 1440 });
      // One frame of this light has too little noise to be merged otherwise.
      expect(capture.light.noise).toBeLessThan(0.012);
      expect(describeMerging(capture.timeline)).toMatch(
        /^[1-9]\d* of \d+ frames fitted/,
      );
      expect(steps).toHaveLength(2);
    } finally {
      video.remove();
      camera.dispose();
      vi.restoreAllMocks();
    }
  }, 120_000);
});
