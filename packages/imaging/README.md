# @stillscan/imaging

Straightening the page and enhancing the result.

Internal library of [stillscan](../../README.md), bundled into `@syncrea/stillscan` and not published on its own. Run `pnpm nx test imaging` to execute its tests.

## Use

```ts
const graphics = createGraphicsProvider(); // shared by all stages of a worker
const rectify = createRectifyStage(graphics);
const enhance = createEnhanceStage(graphics);
const exportPage = createExporter(graphics);

const lens = estimateFocalLength({ views, imageSize }); // from earlier detections
const page = await rectify(
  {
    frame,
    quad,
    ...(lens &&
      lens.confidence >= MIN_FOCAL_LENGTH_CONFIDENCE && {
        focalLength: lens.focalLength,
      }),
  },
  { signal },
);
const steps = enhancementSteps({ preset: 'colour' });
const image = await enhance(
  { frame: page.value.frame, steps, frameCount },
  { signal },
);
const file = await exportPage(image.value, { format: 'jpeg' }, { signal });
```

- A shadow with a soft edge is removed. One with a hard edge looks like print
  and stays.
- A format the browser cannot write fails with `export-failed`. Ask
  `canExport(format)` first.
- `rotation` in the options of an export moves pixels and blends none.

To see what the presets do to simulated photos, draw the pictures into
`tmp/gallery` (not in git):

```sh
VITE_GALLERY=1 pnpm nx test-browser imaging --skip-nx-cache
```
