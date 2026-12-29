/** What the files have in common that friends send back: no script, no request, no other file. */

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ENTITIES[character]);

/** Inside a script element only `<` could end the data early. */
export const embedJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

/** The browser that opens the file is told to run and to fetch nothing. */
export const FILE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** `iphone-14-2026-12-28-1405`, for a file's name. The time keeps two visits apart. */
export const phoneAndTime = (phone: string, now: Date): string => {
  const plain = phone
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  const two = (value: number): string => String(value).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())];
  return `${plain || 'phone'}-${day.join('-')}-${two(now.getHours())}${two(now.getMinutes())}`;
};
