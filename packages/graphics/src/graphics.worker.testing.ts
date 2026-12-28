/** Test helper: draws one pixel inside a worker and posts it. */
import { createGraphics } from './graphics';

const graphics = createGraphics();
if (graphics.success) {
  const target = graphics.value.createTarget({ width: 1, height: 1 });
  if (target.success) {
    const { draw, pass, readPixels } = graphics.value;
    draw(
      pass('void main() { color = vec4(1.0, 0.5, 0.0, 1.0); }'),
      target.value,
    );
    const pixels = readPixels(target.value);
    postMessage(pixels.success ? [...pixels.value.data] : pixels.error.code);
  }
} else {
  postMessage(graphics.error.code);
}
