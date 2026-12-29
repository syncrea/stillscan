/** Checks the reference against the built packages, so `test` depends on their build. */
import { beforeAll, describe, expect, it } from 'vitest';

import { parseComment, signatureText, type ApiEntry } from './api-parser';
import { createLinks, fillGroups, loadApi } from './api-reference';
import { splitComment, toBlocks } from './rich-text';

/** What their few properties mean is said in the description of the type. */
const SELF_EXPLAINING = ['Size', 'Point', 'Quad'];

/** A value that is always the same tells the shapes of a type apart. */
const isFixed = (type: string): boolean =>
  /^('[\w-]+'|true|false|\d+)$/.test(type);

let api: readonly ApiEntry[];
beforeAll(async () => {
  api = await loadApi();
});

const find = (name: string): ApiEntry => {
  const entry = api.find((candidate) => candidate.name === name);
  if (!entry) {
    throw new Error(`"${name}" is not in the API`);
  }
  return entry;
};

/** The defaults that the comments of a type name. */
const documentedDefaults = (name: string): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    find(name).members.flatMap(({ name: member, doc: { defaultValue } }) =>
      defaultValue ? [[member, evaluate(defaultValue)]] : [],
    ),
  );

/** The comments hold plain values in backticks. */
const evaluate = (code: string): unknown =>
  new Function(`return (${code.replaceAll('`', '')})`)();

/** Internal files of the packages. They are fetched, because only their own package may import them. */
const loadSource = (file: string): Promise<Record<string, unknown>> =>
  import(
    /* @vite-ignore */ new URL(`../../../../packages/${file}`, import.meta.url)
      .href
  );

describe('the public API', () => {
  it('has a description for every type, function and constant', () => {
    const missing = api
      .filter(({ doc }) => doc.text === '')
      .map(({ name }) => name);
    expect(missing).toEqual([]);
  });

  it('has a description for every property, method and shape', () => {
    const missing = api
      .filter(({ name }) => !SELF_EXPLAINING.includes(name))
      .flatMap(({ name, members, variants }) => [
        ...members
          .filter(
            ({ doc, signature }) =>
              doc.text === '' && !isFixed(signatureText(signature)),
          )
          .map((member) => `${name}.${member.name}`),
        ...variants
          .filter(({ doc, members: shape }) => shape.length > 0 && !doc.text)
          .map((_, index) => `${name}, shape ${index + 1}`),
      ]);
    expect(missing).toEqual([]);
  });

  it('is in the reference completely, each name once', () => {
    const names = fillGroups(api).flatMap(({ entries }) =>
      entries.map(({ name }) => name),
    );
    expect([...names].sort()).toEqual(api.map(({ name }) => name).sort());
    expect(new Set(names).size).toBe(names.length);
  });

  it('shows nothing of the internal packages', () => {
    expect(JSON.stringify(api)).not.toContain('@stillscan/');
  });

  it('names the defaults that the code uses', async () => {
    const { DEFAULT_CAPTURE_SETTINGS, DEFAULT_ENHANCEMENT_PRESET } =
      await loadSource('core/src/index.ts');
    expect(documentedDefaults('CaptureSettings')).toEqual(
      DEFAULT_CAPTURE_SETTINGS,
    );
    const { defaultValue = '' } = find('DEFAULT_ENHANCEMENT_PRESET').doc;
    expect(evaluate(defaultValue)).toBe(DEFAULT_ENHANCEMENT_PRESET);
    expect(documentedDefaults('ScannerOptions')).toEqual({
      memory: 'auto',
      enhancement: { preset: DEFAULT_ENHANCEMENT_PRESET },
      isAutoCaptureEnabled: true,
    });

    const { DEFAULT_SESSION_SETTINGS } = await loadSource(
      'session/src/settings.ts',
    );
    expect({
      presence: documentedDefaults('PresenceSettings'),
      hints: documentedDefaults('HintSettings'),
      autoCapture: documentedDefaults('AutoCaptureSettings'),
    }).toEqual(DEFAULT_SESSION_SETTINGS);

    const { DEFAULT_IDEAL_SIZE, DEFAULT_MIN_SHORT_SIDE } = await loadSource(
      'camera/src/camera.ts',
    );
    expect(documentedDefaults('CameraSettings')).toEqual({
      idealSize: DEFAULT_IDEAL_SIZE,
      minShortSide: DEFAULT_MIN_SHORT_SIDE,
    });

    const { DEFAULT_EXPORT_QUALITY } = await loadSource(
      'imaging/src/export.ts',
    );
    expect(documentedDefaults('ExportOptions')).toEqual({
      format: 'jpeg',
      quality: DEFAULT_EXPORT_QUALITY,
    });
  });
});

describe('signatures', () => {
  it('are readable on one line', () => {
    const { signature, members } = find('Scanner');
    expect(signatureText(signature)).toBe('Scanner');
    const start = members.find(({ name }) => name === 'start');
    expect(start && signatureText(start.signature)).toBe(
      '(video: HTMLVideoElement, options?: { deviceId?: string; }): Promise<Result<{ size: Size; }>>',
    );
  });

  it('link types and codes', () => {
    const findLink = createLinks(api);
    const linked = find('validateQuad').signature.flatMap(
      ({ reference }) => (reference && findLink(reference)) ?? [],
    );
    expect(linked).toEqual([
      '#Quad',
      '#Result',
      '#Quad',
      '/guide/hints-and-errors/#invalid-corners',
    ]);
    expect(findLink('resume()')).toBe('#Scanner.resume');
    expect(findLink('strength')).toBeUndefined();
  });

  it('keep the comments of a union with its members', () => {
    const { variants } = find('StopReason');
    expect(variants[0].signature && signatureText(variants[0].signature)).toBe(
      "'target-reached'",
    );
    expect(variants[0].doc.text).toBe('The picture is as good as asked for.');
  });
});

describe('comments', () => {
  it('are split into text and tags', () => {
    expect(
      parseComment(
        '/**\n * Two\n * lines.\n *\n * @defaultValue `3`\n * @example\n * ```ts\n * go();\n * ```\n */',
      ),
    ).toEqual({ text: 'Two\nlines.', defaultValue: '`3`', example: 'go();' });
  });

  it('keep their paragraphs and lists', () => {
    expect(toBlocks('One\ntwo.\n\n- a\n  b\n- c')).toEqual([
      { type: 'paragraph', text: 'One two.' },
      { type: 'list', items: ['a b', 'c'] },
    ]);
  });

  it('can have strong words, links and linked names', () => {
    const findLink = (code: string): string | undefined =>
      code === 'Size' ? '#Size' : undefined;
    expect(splitComment('**Mind** `Size`, see [this](/a/).', findLink)).toEqual(
      [
        { text: 'Mind', isCode: false, isStrong: true },
        { text: ' ', isCode: false },
        { text: 'Size', isCode: true, href: '#Size' },
        { text: ', see ', isCode: false },
        { text: 'this', isCode: false, href: '/a/' },
        { text: '.', isCode: false },
      ],
    );
  });
});
