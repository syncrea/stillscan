import { readFile } from 'node:fs/promises';
import { DESIGN_TOKENS } from './tokens';

it('documents every token in the README, and no other', async () => {
  const readme = await readFile(
    new URL('../README.md', import.meta.url),
    'utf8',
  );
  const documented = [...readme.matchAll(/^\| `--stillscan-([\w-]+)`/gm)];
  expect(documented.map(([, name]) => name)).toEqual(
    DESIGN_TOKENS.map(({ name }) => name),
  );
});
