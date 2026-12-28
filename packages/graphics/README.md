# @stillscan/graphics

WebGL2 context, textures and shader passes shared by the image stages.

Internal library of [stillscan](../../README.md), bundled into `@syncrea/stillscan` and not published on its own. Run `pnpm nx test graphics` to execute its tests.

## Use

```ts
const provider = createGraphicsProvider(); // one per worker
const graphics = provider.get(); // a Result; a new context after a GPU loss
const source = graphics.value.upload(frame); // the frame is only borrowed
const target = graphics.value.createTarget({
  width,
  height,
  format: 'rgba16f',
});
graphics.value.draw(graphics.value.pass(FRAGMENT), target.value, {
  textures: { u_image: source.value },
  uniforms: { u_h: homography }, // row by row, as in core
  blend: 'add',
});
const pixels = graphics.value.readPixels(target.value);
graphics.value.free(source.value, target.value);
```

Row 0 is the top row everywhere, and `gl_FragCoord.xy` equals core's pixel
coordinates. What a fragment shader gets for free is described in `pass.ts`.
Check `capabilities.renderable` before asking for a float target.
