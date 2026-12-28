import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pageDetector } from './page-detector';

describe('pageDetector', () => {
  it('points at the file in the package, which is the documented one', async () => {
    const file = await readFile(new URL(pageDetector().url));
    const readme = await readFile(
      new URL('../README.md', import.meta.url),
      'utf8',
    );
    const hash = createHash('sha256').update(file).digest('hex');
    expect(readme).toContain(hash);
    expect(pageDetector().byteSize).toBe(file.length);
  });

  it('points at the copy an app hosts', () => {
    expect(pageDetector({ url: '/models/page.onnx' }).url).toBe(
      '/models/page.onnx',
    );
    const url = new URL('https://example.org/page.onnx');
    expect(pageDetector({ url }).url).toBe('https://example.org/page.onnx');
  });
});
