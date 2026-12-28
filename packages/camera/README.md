# @stillscan/camera

Camera permission, device choice, resolution, and the live frame source.

```ts
const camera = createCamera({ video, onEnded, onSizeChange });
const started = await camera.start(); // { size, deviceId } or a code
const unwatch = camera.watch({ onFrame: newest.offer, isReady: newest.isIdle });
await camera.burst({
  count: 15,
  crop,
  signal,
  onFrame: (frame) => keep(frame),
});
camera.stop();
```

- Live frames wrap the camera's own buffer (`VideoFrame`) and have to be closed soon. Burst frames are copies (`ImageBitmap`) and can be kept.
- `PictureSource` is what the rest of the SDK needs from a camera: `size`, `watch` and `burst`.
- The browser tests use Chromium's fake camera. They show nothing about iOS, and no test here replaces a run on a phone.

Internal library of [stillscan](../../README.md), bundled into `@syncrea/stillscan` and not published on its own. Run `pnpm nx test camera` to execute its tests.
