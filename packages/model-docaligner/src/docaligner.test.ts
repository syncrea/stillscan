import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { docaligner } from './docaligner';

describe('docaligner', () => {
  it('points at the file in the package, which is the documented one', async () => {
    const file = await readFile(new URL(docaligner().url));
    const readme = await readFile(
      new URL('../README.md', import.meta.url),
      'utf8',
    );
    const hash = createHash('sha256').update(file).digest('hex');
    expect(readme).toContain(hash);
    expect(docaligner().byteSize).toBe(file.length);
  });

  it('points at the copy an app hosts', () => {
    expect(docaligner({ url: '/models/page.onnx' }).url).toBe(
      '/models/page.onnx',
    );
    const url = new URL('https://example.org/page.onnx');
    expect(docaligner({ url }).url).toBe('https://example.org/page.onnx');
  });
});
