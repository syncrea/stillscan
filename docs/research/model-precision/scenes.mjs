/**
 * Draws the pictures: 500 with a page and 200 without to report on, and 160
 * others to calibrate and choose with. Their seeds do not overlap.
 *
 *     node docs/research/model-precision/scenes.mjs <work folder>
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { chromium, startServer } from './server.mjs';

const PAGES = 6;
const work = resolve(process.argv[2]);
await mkdir(join(work, 'scenes'), { recursive: true });
const groups = ['usual', 'dim', 'noisy', 'turned', 'cut off'];
const list = (set, first, perGroup, empties) =>
  [
    ...groups.flatMap((group) => Array(perGroup).fill(group)),
    ...Array(empties).fill('empty'),
  ].map((group, i) => ({ set, group, seed: first + i }));
const jobs = [
  ...list('report', 100_000, 100, 200),
  ...list('calibrate', 900_000, 26, 30),
];

const server = await startServer(work, {}, (name, body) =>
  writeFile(join(work, 'scenes', `${name}.bin`), body),
);
const rows = [];
let next = 0;
await Promise.all(
  Array.from({ length: PAGES }, async () => {
    // One browser each, so that they run in parallel.
    const own = await chromium.launch();
    const page = await own.newPage();
    page.on('pageerror', (error) => console.error(error));
    await page.goto(`${server.resolvedUrls.local[0]}empty`);
    await page.addScriptTag({ type: 'module', url: '/scenes-page.mjs' });
    await page.waitForFunction(() => window.draw);
    while (next < jobs.length) {
      const at = next++;
      const { set, group, seed } = jobs[at];
      rows[at] = {
        set,
        ...(await page.evaluate(([g, s]) => window.draw(g, s), [group, seed])),
      };
    }
    await own.close();
  }),
);
await server.close();
await writeFile(join(work, 'scenes.json'), JSON.stringify(rows));
console.log(`${rows.length} scenes`);
