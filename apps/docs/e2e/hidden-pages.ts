import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

/** The built files that mention a page nobody should find by accident, apart from its own. */
export const findMentions = async (
  dist: string,
  text: string,
  own: RegExp,
): Promise<readonly string[]> => {
  const files = (await readdir(dist, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => /\.(html|xml|txt|json|js|css|webmanifest)$/.test(file))
    .map((file) => ({
      file,
      name: relative(dist, file).replaceAll('\\', '/'),
    }))
    .filter(({ name }) => !own.test(name));
  const mentions = await Promise.all(
    files.map(async ({ name, file }) =>
      (await readFile(file, 'utf8')).includes(text) ? [name] : [],
    ),
  );
  return mentions.flat();
};
