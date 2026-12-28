# @stillscan/fusion

Turns frames of a page into one clean picture: sharpness scoring, alignment and a running stack.

```ts
const graphics = createGraphicsProvider();
const stages = {
  score: createScoreStage(),
  align: createAlignStage(),
  fuse: createFuseStage(graphics),
};

// One collector per page in view.
const collector = createCollector({
  stages,
  onState: ({ progress }) => showProgress(progress),
});
collector.offer(frame, quad); // for every camera frame; closes what it does not need
collector.discard(); // the page changed or left
const result = await collector.finish({ signal }); // the shutter; keep offering until it resolves
```

- The collector closes every frame it is given. Only the frame in the result is yours.
- More frames remove noise, not blur. A capture waits for a noise level, never for sharpness.
- `quality.browser.test.ts` prints how the result compares with the sharpest frame on simulated frames. The simulator has no rolling shutter, no curved paper and none of a phone's own noise removal.

Internal library of [stillscan](../../README.md), bundled into `@syncrea/stillscan` and not published on its own. Run `pnpm nx test fusion` to execute its tests.
