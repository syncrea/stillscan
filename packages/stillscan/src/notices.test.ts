import { readFile } from 'node:fs/promises';

const read = (path: string): Promise<string> =>
  readFile(new URL(path, import.meta.url), 'utf8');

describe('the notices of third parties', () => {
  it('belong to the ONNX Runtime that is bundled, and are published', async () => {
    const { devDependencies, files } = JSON.parse(
      await read('../package.json'),
    ) as {
      readonly devDependencies: Readonly<Record<string, string>>;
      readonly files: readonly string[];
    };
    const version = devDependencies['onnxruntime-web'];
    const notices = await read('../THIRD-PARTY-NOTICES.txt');
    expect(notices).toContain(`ONNX Runtime Web ${version},`);
    expect(notices).toContain('Copyright (c) Microsoft Corporation');
    expect(files).toContain('THIRD-PARTY-NOTICES.txt');
  });
});
