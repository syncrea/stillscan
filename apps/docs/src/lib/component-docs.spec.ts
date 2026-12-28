import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { ELEMENT_DOCS, EVENT_DOCS } from './component-docs';

const readElement = (name: string): Promise<string> =>
  readFile(
    new URL(
      `../../../../packages/ui/src/${name.replace('stillscan-', '')}.ts`,
      import.meta.url,
    ),
    'utf8',
  );

const tagged = (source: string, tag: string): readonly string[] =>
  [...source.matchAll(new RegExp(`^ \\* @${tag} ([\\w-]+) -`, 'gm'))]
    .map(([, name]) => name)
    .sort();

describe.each(Object.entries(ELEMENT_DOCS))('%s', (name, docs) => {
  it('is documented with the parts and slots it has', async () => {
    const source = await readElement(name);
    expect(tagged(source, 'csspart')).not.toEqual([]);
    expect(Object.keys(docs.parts).sort()).toEqual(tagged(source, 'csspart'));
    expect(Object.keys(docs.slots).sort()).toEqual(tagged(source, 'slot'));
  });

  it('is named as the sender of exactly its events', async () => {
    const sent = Object.entries(EVENT_DOCS)
      .filter(([, { sentBy }]) =>
        sentBy.includes(name.replace('stillscan-', '')),
      )
      .map(([event]) => event);
    expect(sent.sort()).toEqual(tagged(await readElement(name), 'fires'));
  });
});
