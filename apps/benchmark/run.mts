/** Runs the benchmark: `pnpm nx bench benchmark`, or `BENCH=full` in front of it for more pages. */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createScheduler, createWorker } from 'tesseract.js';
import { preview } from 'vite';
import type { CaptureOutcome, DetectionOutcome } from './src/page.ts';
import { wordsRead } from './src/words.ts';

const isFull = process.env['BENCH'] === 'full';
const PAGES = isFull ? 200 : 32;
const EMPTY = isFull ? 50 : 8;
const READERS = 4;

const HD = { width: 1080, height: 1920 };
const LARGE = { width: 3072, height: 4080 };

type Kind = 'letter' | 'invoice' | 'form';
interface Run {
  readonly name: string;
  readonly size: typeof HD;
  readonly condition: 'good light' | 'dim light' | 'shaky hand';
  readonly pages: readonly (readonly [kind: Kind, seed: number])[];
}
const hdPages: Run['pages'] = isFull
  ? [1, 2, 3, 4].flatMap((seed) =>
      (['letter', 'invoice', 'form'] as const).map(
        (kind) => [kind, seed] as const,
      ),
    )
  : [
      ['letter', 1],
      ['invoice', 2],
    ];
const largePages: Run['pages'] = isFull
  ? [
      ['letter', 1],
      ['invoice', 2],
      ['form', 3],
    ]
  : [['letter', 1]];
const RUNS: readonly Run[] = [
  { name: '1080 x 1920', size: HD, condition: 'good light', pages: hdPages },
  { name: '1080 x 1920', size: HD, condition: 'dim light', pages: hdPages },
  { name: '1080 x 1920', size: HD, condition: 'shaky hand', pages: hdPages },
  // A large page takes a minute to draw and scan, so the short run has one only.
  ...(isFull
    ? [
        {
          name: '3072 x 4080',
          size: LARGE,
          condition: 'good light' as const,
          pages: largePages,
        },
      ]
    : []),
  {
    name: '3072 x 4080',
    size: LARGE,
    condition: 'dim light',
    pages: largePages,
  },
];

const root = import.meta.dirname;
const start = performance.now();
const seconds = (): string =>
  `${Math.round((performance.now() - start) / 1000)} s`;
const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
const quantile = (values: readonly number[], share: number): number =>
  [...values].sort((a, b) => a - b)[
    Math.min(values.length - 1, Math.floor(values.length * share))
  ];
const range = (values: readonly number[], digits: number): string =>
  values.length > 0
    ? `${Math.min(...values).toFixed(digits)} to ${Math.max(...values).toFixed(digits)}`
    : '-';
const percent = (value: number, digits = 1): string =>
  `${(value * 100).toFixed(digits)} %`;

const pictures = join(root, 'tmp');
await mkdir(pictures, { recursive: true });

// The language data comes with packages, so nothing is downloaded.
const languages = ['eng', 'deu'];
const require = createRequire(import.meta.url);
for (const code of languages) {
  const name = `${code}.traineddata.gz`;
  await copyFile(
    require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${name}`),
    join(pictures, name),
  );
}
const readers = createScheduler();
for (let i = 0; i < READERS; i++) {
  readers.addWorker(
    await createWorker(languages, 1, {
      langPath: pictures,
      cacheMethod: 'none',
    }),
  );
}
const read = async (
  file: string,
  words: readonly string[],
): Promise<number> => {
  const { data } = await readers.addJob(
    'recognize',
    Buffer.from(file, 'base64'),
  );
  return wordsRead(words, data.text);
};

const server = await preview({
  root,
  configFile: join(root, 'vite.config.mts'),
  preview: { port: 0, host: '127.0.0.1' },
});
const browser = await chromium.launch();
const lines: string[] = [];
const say = (line = ''): void => {
  lines.push(line);
  console.log(line);
  writeFileSync(join(pictures, 'result.md'), `${lines.join('\n')}\n`);
};

try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(error));
  await page.goto(server.resolvedUrls?.local[0] ?? '');
  await page.waitForFunction(() => 'benchmark' in window);

  const found: DetectionOutcome[] = [];
  const tight: DetectionOutcome[] = [];
  let falseFinds = 0;
  for (let seed = 0; seed < PAGES + EMPTY; seed++) {
    const outcome = await page.evaluate(
      ([seed, hasPage]) => window.benchmark.detect(seed, hasPage),
      [seed, seed < PAGES] as const,
    );
    if (outcome.tight) {
      found.push(outcome.whole);
      tight.push(outcome.tight);
    } else if (outcome.whole.found) {
      falseFinds++;
    }
  }
  say(
    '| Picture | IoU above 0.9 | Median IoU | Median corner error | 90 % below |',
  );
  say('| --- | --- | --- | --- | --- |');
  const detectionRow = (
    name: string,
    outcomes: readonly DetectionOutcome[],
  ): void => {
    const errors = outcomes
      .filter(({ found: isFound }) => isFound)
      .map(({ cornerError }) => cornerError);
    say(
      `| ${name} | ${percent(outcomes.filter(({ iou }) => iou > 0.9).length / outcomes.length)} | ${quantile(
        outcomes.map(({ iou }) => iou),
        0.5,
      ).toFixed(
        3,
      )} | ${percent(quantile(errors, 0.5), 2)} | ${percent(quantile(errors, 0.9), 2)} |`,
    );
  };
  detectionRow('Whole', found);
  detectionRow('Cut to the page and 5 % around it', tight);
  say();
  say(`False finds: ${falseFinds} of ${EMPTY}. (${seconds()})`);
  say();

  const best = await Promise.all(
    hdPages.slice(0, 3).map(async ([kind, seed]) => {
      const file = await page.evaluate(
        ([kind, seed]) => window.benchmark.clean(kind, seed),
        [kind, seed] as const,
      );
      return { kind, seed, file };
    }),
  );

  say(
    '| Camera | Condition | Pages | Sharpest frame | Stack | Better / worse | Frames in a stack | No stack | Noise left |',
  );
  say('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const wordsOf = new Map<string, readonly string[]>();
  for (const { name, size, condition, pages } of RUNS) {
    const results = [];
    for (const [kind, seed] of pages) {
      const words = await page.evaluate(
        ([kind, seed]) => window.benchmark.words(kind, seed),
        [kind, seed] as const,
      );
      const { stacked, sharpest } = await page.evaluate(
        (request) => window.benchmark.capture(request),
        {
          document: kind,
          condition,
          size,
          seed,
          frameCount: 13,
          interval: size === LARGE ? 900 : 250,
        },
      );
      console.error(
        `${name} ${condition} ${kind} ${seed}: captured after ${seconds()}`,
      );
      wordsOf.set(`${kind}-${seed}`, words);
      const save = (
        { file }: CaptureOutcome,
        strategy: string,
      ): Promise<void> =>
        writeFile(
          join(
            pictures,
            `${kind}-${seed}-${size.width}-${condition.replace(' ', '-')}-${strategy}.jpg`,
          ),
          Buffer.from(file, 'base64'),
        );
      await save(stacked, 'stacked');
      await save(sharpest, 'sharpest');
      // Read later, side by side.
      results.push({
        stacked,
        shares: Promise.all([
          read(sharpest.file, words),
          read(stacked.file, words),
        ]),
      });
    }
    const shares = await Promise.all(results.map((result) => result.shares));
    const captures = results.map(({ stacked: { page: info } }) =>
      info.source.type === 'camera' ? info.source.capture : undefined,
    );
    const stacks = captures.flatMap((capture) =>
      capture?.strategy === 'stacked' ? [capture] : [],
    );
    say(
      `| ${name} | ${condition} | ${pages.length} | ${percent(mean(shares.map(([a]) => a)))} | ${percent(
        mean(shares.map(([, b]) => b)),
      )} | ${shares.filter(([a, b]) => b > a).length} / ${shares.filter(([a, b]) => b < a).length} | ${range(
        stacks.map(({ frameCount }) => frameCount),
        0,
      )} | ${pages.length - stacks.length} | ${range(
        stacks.map(({ noise }) => noise),
        3,
      )} |`,
    );
  }
  const ceiling = await Promise.all(
    best.map(({ kind, seed, file }) =>
      read(file, wordsOf.get(`${kind}-${seed}`) ?? []),
    ),
  );
  say();
  say(
    `The same documents without a camera: ${percent(mean(ceiling))}. (${seconds()})`,
  );
} finally {
  await browser.close();
  await readers.terminate();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
