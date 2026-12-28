/** Cuts a named region out of a sample file. Throws when it is not there, so a typo stops the build. */
export const readRegion = (source: string, name: string): string => {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.trim() === `// #region ${name}`);
  const length = lines
    .slice(start + 1)
    .findIndex((line) => line.trim() === '// #endregion');
  if (start < 0 || length < 1) {
    throw new Error(`There is no sample region "${name}"`);
  }
  return lines
    .slice(start + 1, start + 1 + length)
    .join('\n')
    .trim();
};
