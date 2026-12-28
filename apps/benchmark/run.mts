/**
 * Runs the benchmark: `pnpm nx bench benchmark`. `BENCH=full` in front of it
 * takes more pages; `BENCH=dark` only reads dark pages, `BENCH=moving` only
 * those of a hand that moves; `BENCH=noise` only works out from which noise on merging pays, and how long a hold in dim light
 * has to be. `MODEL=docaligner` takes that model instead of our own.
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createScheduler, createWorker } from 'tesseract.js';
import { preview } from 'vite';
import type {
  CaptureOutcome,
  CaptureRequest,
  DetectionOutcome,
} from './src/page.ts';
import type { Light } from './src/scenes.ts';
import { wordsRead } from './src/words.ts';

const isFull = process.env['BENCH'] === 'full';
const isDarkOnly = process.env['BENCH'] === 'dark';
const isMovingOnly = process.env['BENCH'] === 'moving';
const isNoiseOnly = process.env['BENCH'] === 'noise';
const modelName =
  process.env['MODEL'] === 'docaligner' ? 'docaligner' : 'page-detector';
const PAGES = isFull ? 200 : 32;
const EMPTY = isFull ? 50 : 8;
const READERS = 4;

const HD = { width: 1080, height: 1920 };
const LARGE = { width: 3072, height: 4080 };

type Kind = 'letter' | 'invoice' | 'form';
interface Run {
  readonly name: string;
  readonly size: typeof HD;
  readonly condition: keyof typeof CONDITIONS;
  readonly pages: readonly (readonly [kind: Kind, seed: number])[];
}

const CONDITIONS = {
  'good light': { brightness: 1, noise: 1, exposureTime: 1 / 100 },
  // An evening lamp: a tenth of the light, a longer exposure and three times the noise.
  'dim light': { brightness: 0.12, noise: 3, exposureTime: 1 / 30 },
  // Indoors by day, with three times the usual tremor.
  'shaky hand': {
    brightness: 0.5,
    noise: 1.5,
    exposureTime: 1 / 60,
    tremor: 0.3,
  },
  // A page that looks dark to the camera, with noise in soft blotches. The
  // first frames come while the phone still moves into place.
  'dark page': {
    brightness: 0.22,
    noise: 0.7,
    grain: 1,
    exposureTime: 1 / 120,
    framesPerSecond: 4,
    arrival: {
      duration: 0.5,
      turn: 8,
      tilt: { x: 10, y: -7 },
      shift: { x: 0.04, y: 0.03 },
      distance: 0.2,
    },
  },
  // A slow swing of 4 mm to each side, up to 2 cm per second, as when somebody
  // is still looking for the right place. The exposure is that of a lamp.
  'moving hand': {
    brightness: 0.5,
    noise: 1,
    exposureTime: 1 / 30,
    framesPerSecond: 8,
    sway: { x: 4, y: 2, period: 1.3 },
  },
} as const satisfies Readonly<Record<string, Light>>;

/** From good to dim, for the noise curve. */
const LIGHT_LEVELS: readonly Light[] = [
  { brightness: 1, noise: 1, exposureTime: 1 / 100 },
  { brightness: 0.5, noise: 1.5, exposureTime: 1 / 60 },
  { brightness: 0.35, noise: 1.8, exposureTime: 1 / 50 },
  { brightness: 0.25, noise: 2, exposureTime: 1 / 40 },
  { brightness: 0.18, noise: 2.5, exposureTime: 1 / 30 },
  { brightness: 0.12, noise: 3, exposureTime: 1 / 30 },
];

/** The simulated bar is 3 % of the page's height. Half of it gone counts as cut off. */
const BAR_CUT = 0.015;

const FRAMES = 13;
/** Milliseconds between two frames: about as long as the measured phone looks at one. */
const HD_INTERVAL = 250;
/** Milliseconds from the first outline to the shutter, about as long as an automatic one takes. */
const HD_SHUTTER = 500;
/** The dark page has to come to rest first. */
const DARK_SHUTTER = 1250;
/** Conditions in which the scanner decides itself when to take the picture. */
const TAKEN_BY_ITSELF: Run['condition'] = 'moving hand';
/** This computer draws without a GPU, so at the large size everything takes that much longer, limits included. */
const LARGE_SLOWDOWN = 3.6;
/** Limits for noisy light that are compared, in milliseconds. */
const HOLDS = [500, 1000, 1500, 2000, 2500];
const TIME_LIMITS = { timeLimit: 500, noisyTimeLimit: 1500 };

const hdPages: Run['pages'] =
  isFull || isNoiseOnly || isDarkOnly || isMovingOnly
    ? [1, 2, 3, 4].flatMap((seed) =>
        (['letter', 'invoice', 'form'] as const).map(
          (kind) => [kind, seed] as const,
        ),
      )
    : [
        ['letter', 1],
        ['invoice', 2],
      ];
const largePages: Run['pages'] =
  isFull || isDarkOnly || isMovingOnly
    ? [
        ['letter', 1],
        ['invoice', 2],
        ['form', 3],
      ]
    : [['letter', 1]];
const ALL_RUNS: readonly Run[] = [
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
  { name: '1080 x 1920', size: HD, condition: 'dark page', pages: hdPages },
  {
    name: '3072 x 4080',
    size: LARGE,
    condition: 'dark page',
    pages: largePages,
  },
  { name: '1080 x 1920', size: HD, condition: 'moving hand', pages: hdPages },
  {
    name: '3072 x 4080',
    size: LARGE,
    condition: 'moving hand',
    pages: largePages,
  },
];
/** One row alone, as `good light 1080`: many in a row fill the memory. */
const onlyRow = process.env['ROW'];
const RUNS = ALL_RUNS.filter(({ name, condition }) =>
  onlyRow
    ? `${condition} ${name}`.startsWith(onlyRow)
    : isDarkOnly
      ? condition === 'dark page'
      : !isMovingOnly || condition === 'moving hand',
);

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
  writeFileSync(
    join(pictures, `result-${modelName}.md`),
    `${lines.join('\n')}\n`,
  );
};

try {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.error(error));
  await page.goto(`${server.resolvedUrls?.local[0] ?? ''}?model=${modelName}`);
  say(`Model: ${modelName}`);
  say();
  await page.waitForFunction(() => 'benchmark' in window);

  const measureDetection = async (): Promise<void> => {
    const found: DetectionOutcome[] = [];
    const tight: DetectionOutcome[] = [];
    const withBar: DetectionOutcome[] = [];
    let falseFinds = 0;
    for (let seed = 0; seed < PAGES + EMPTY; seed++) {
      const outcome = await page.evaluate(
        ([seed, hasPage]) => window.benchmark.detect(seed, hasPage),
        [seed, seed < PAGES] as const,
      );
      if (outcome.tight) {
        found.push(outcome.whole);
        tight.push(outcome.tight);
        if (outcome.hasBar && outcome.whole.found) {
          withBar.push(outcome.whole);
        }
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
    say(
      `Bar along the upper edge cut off: ${withBar.filter(({ topCut }) => topCut > BAR_CUT).length} of ${withBar.length} pages that were found.`,
    );
    say(
      `Not found at all: ${found.filter((outcome) => !outcome.found).length} whole, ${tight.filter((outcome) => !outcome.found).length} cut.`,
    );
    say(`False finds: ${falseFinds} of ${EMPTY}. (${seconds()})`);
    say();
  };

  const wordsOf = new Map<string, readonly string[]>();
  /** Captures one page with several settings, saves the files and reads them. */
  const captureAndRead = async (
    label: string,
    request: CaptureRequest,
  ): Promise<{
    readonly outcomes: readonly CaptureOutcome[];
    /** Read meanwhile, side by side with the next captures. */
    readonly shares: Promise<readonly number[]>;
  }> => {
    const { document: kind, seed } = request;
    const words = await page.evaluate(
      ([kind, seed]) => window.benchmark.words(kind, seed),
      [kind, seed] as const,
    );
    wordsOf.set(`${kind}-${seed}`, words);
    const outcomes = await page.evaluate(
      (asked) => window.benchmark.capture(asked),
      request,
    );
    console.error(`${label} ${kind} ${seed}: captured after ${seconds()}`);
    await Promise.all(
      outcomes.map(({ file }, i) =>
        writeFile(
          join(
            pictures,
            `${kind}-${seed}-${label.replaceAll(' ', '-')}-${i + 1}.jpg`,
          ),
          Buffer.from(file, 'base64'),
        ),
      ),
    );
    return {
      outcomes,
      shares: Promise.all(outcomes.map(({ file }) => read(file, words))),
    };
  };

  /** From which noise on a merged picture is easier to read than the sharpest of the same frames. */
  const measureNoise = async (): Promise<void> => {
    say(
      '| Noise of one frame | Brightness | Sharpest frame | Few merged | More merged | All merged | Noise left (few, more, all) |',
    );
    say('| --- | --- | --- | --- | --- | --- | --- |');
    for (const light of LIGHT_LEVELS) {
      const plan = {
        size: HD,
        light,
        frameCount: FRAMES,
        interval: HD_INTERVAL,
        shutter: 'after-all',
      } as const;
      // About the noise that the score stage finds; it decides how many frames are merged.
      const single =
        (0.0057 * (light.noise ?? 1)) / (light.brightness ?? 1) ** 0.45;
      const results: Awaited<ReturnType<typeof captureAndRead>>[] = [];
      for (const [kind, seed] of hdPages) {
        results.push(
          await captureAndRead(`noise ${light.brightness}`, {
            ...plan,
            document: kind,
            seed,
            settings: [
              { strategy: 'sharpest', timeLimit: 100, noisyTimeLimit: 100 },
              ...[4, 7].map((count) => ({
                noiseTarget: single / Math.sqrt(count - 0.5),
                timeLimit: 100,
                noisyTimeLimit: 100,
              })),
              { noiseTarget: 0, timeLimit: 100, noisyTimeLimit: 100 },
            ],
          }),
        );
      }
      const shares = await Promise.all(results.map((result) => result.shares));
      const originsOf = (setting: number) =>
        results.flatMap(({ outcomes }) => {
          const { source } = outcomes[setting].page;
          return source.type === 'camera' ? [source.capture] : [];
        });
      const measured = results.map(({ outcomes }) => outcomes[0].measured);
      const column = (setting: number): string => {
        const stacks = originsOf(setting).filter(
          ({ strategy }) => strategy === 'stacked',
        );
        const counts = range(
          stacks.map(({ frameCount }) => frameCount),
          0,
        );
        return `${percent(mean(shares.map((row) => row[setting])))}${setting > 0 ? ` (${counts}; ${stacks.length} of ${hdPages.length} pages)` : ''}`;
      };
      const noiseLeft = [1, 2, 3].map((setting) => {
        const stacks = originsOf(setting).flatMap((origin) =>
          origin.strategy === 'stacked' ? [origin.noise] : [],
        );
        return stacks.length > 0 ? mean(stacks).toFixed(4) : '-';
      });
      say(
        `| ${mean(measured.map(({ light: { noise = NaN } }) => noise)).toFixed(4)} | ${mean(measured.map(({ light: { brightness = NaN } }) => brightness)).toFixed(2)} | ${[0, 1, 2, 3].map(column).join(' | ')} | ${noiseLeft.join(', ')} |`,
      );
    }
    say();
  };

  /** What a person gets with the default settings, next to the best single frame of all. */
  const measureReading = async (): Promise<void> => {
    say(
      '| Camera | Condition | Pages | Sharpest of all frames | As shipped | Better / worse | Single frames | Frames in a stack | Noise of one frame | Held after the shutter | Marked as blurred |',
    );
    say('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const { name, size, condition, pages } of RUNS) {
      const isByItself = condition === TAKEN_BY_ITSELF;
      // How fast a page moves can only be told in real time.
      const slowdown = size === LARGE && !isByItself ? LARGE_SLOWDOWN : 1;
      const results = [];
      for (const [kind, seed] of pages) {
        const request = {
          document: kind,
          light: CONDITIONS[condition],
          size,
          seed,
          frameCount: isByItself ? 2 * FRAMES : FRAMES,
          interval: isByItself ? HD_INTERVAL / 2 : HD_INTERVAL * slowdown,
        };
        const best = await captureAndRead(`${size.width} ${condition} best`, {
          ...request,
          shutter: 'after-all',
          settings: [{ strategy: 'sharpest' }],
        });
        const shipped = await captureAndRead(`${size.width} ${condition}`, {
          ...request,
          shutter: isByItself
            ? 'by-itself'
            : (condition === 'dark page' ? DARK_SHUTTER : HD_SHUTTER) *
              slowdown,
          settings: [
            {
              timeLimit: TIME_LIMITS.timeLimit * slowdown,
              noisyTimeLimit: TIME_LIMITS.noisyTimeLimit * slowdown,
            },
          ],
        });
        results.push({ best, shipped });
      }
      const shares = await Promise.all(
        results.map(async ({ best, shipped }) => [
          (await best.shares)[0],
          (await shipped.shares)[0],
        ]),
      );
      const outcomes = results.map(({ shipped }) => shipped.outcomes[0]);
      const stacks = outcomes.flatMap(({ page: { source } }) =>
        source.type === 'camera' && source.capture.strategy === 'stacked'
          ? [source.capture]
          : [],
      );
      say(
        `| ${name} | ${condition} | ${pages.length} | ${percent(mean(shares.map(([a]) => a)))} | ${percent(
          mean(shares.map(([, b]) => b)),
        )} | ${shares.filter(([a, b]) => b > a).length} / ${shares.filter(([a, b]) => b < a).length} | ${pages.length - stacks.length} | ${range(
          stacks.map(({ frameCount }) => frameCount),
          0,
        )} | ${range(
          outcomes.flatMap(({ measured }) => measured.light.noise ?? []),
          4,
        )} | ${range(
          outcomes.map(({ measured }) => measured.taken / slowdown / 1000),
          2,
        )} s | ${
          outcomes.filter(
            ({ page: { source } }) =>
              source.type === 'camera' && source.capture.isLikelyBlurred,
          ).length
        } |`,
      );
      console.error(
        JSON.stringify(shares.map((row) => row.map((v) => +v.toFixed(3)))),
      );
    }
    const clean = await Promise.all(
      hdPages
        .slice(0, 3)
        .map(async ([kind, seed]) =>
          read(
            await page.evaluate(
              ([kind, seed]) => window.benchmark.clean(kind, seed),
              [kind, seed] as const,
            ),
            wordsOf.get(`${kind}-${seed}`) ?? [],
          ),
        ),
    );
    say();
    say(
      `The same documents without a camera: ${percent(mean(clean))}. (${seconds()})`,
    );
  };

  /** How long a hold in dim light has to be. */
  const measureHold = async (): Promise<void> => {
    say(
      '| Longest hold in dim light | Words read | Frames in a stack | Single |',
    );
    say('| --- | --- | --- | --- |');
    const results: Awaited<ReturnType<typeof captureAndRead>>[] = [];
    for (const [kind, seed] of hdPages) {
      results.push(
        await captureAndRead('hold', {
          document: kind,
          light: CONDITIONS['dim light'],
          size: HD,
          seed,
          frameCount: FRAMES,
          interval: HD_INTERVAL,
          shutter: HD_SHUTTER,
          settings: HOLDS.map((noisyTimeLimit) => ({ noisyTimeLimit })),
        }),
      );
    }
    const shares = await Promise.all(results.map((result) => result.shares));
    HOLDS.forEach((hold, setting) => {
      const counts = results.flatMap(({ outcomes }) => {
        const { source } = outcomes[setting].page;
        return source.type === 'camera' && source.capture.strategy === 'stacked'
          ? [source.capture.frameCount]
          : [];
      });
      say(
        `| ${hold / 1000} s | ${percent(mean(shares.map((row) => row[setting])))} | ${range(counts, 0)}, ${mean(counts).toFixed(1)} on average | ${hdPages.length - counts.length} |`,
      );
    });
    say();
  };

  if (isNoiseOnly) {
    await measureNoise();
    await measureHold();
  } else {
    if (!isDarkOnly && !isMovingOnly && !onlyRow) {
      await measureDetection();
    }
    await measureReading();
  }
} finally {
  await browser.close();
  await readers.terminate();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
