/**
 * Reads the files that friends send from the phone test of the website and
 * prints tables that compare their phones. `pnpm phone-tests --help`.
 */
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

type Row = Readonly<Record<string, string>>;

/** What is needed of the website's own reader, which alone knows the format. */
interface ReportReader {
  readonly readReport: (content: string) =>
    | {
        readonly success: true;
        readonly report: {
          readonly steps: readonly unknown[];
          readonly remarks?: string;
        };
      }
    | { readonly success: false; readonly error: string };
  readonly describePhone: (report: unknown) => Row;
  readonly describeStep: (step: unknown) => Row;
  readonly describeErrors: (report: unknown) => readonly string[];
}

const HELP = `Compares phones by the result files of the website's phone test.

  pnpm phone-tests                     all files in apps/lab/results/
  pnpm phone-tests <file> [<file> ...] only these files

It reads the .html files, and .txt files with the text that people copy where
they cannot save. Put them into apps/lab/results/, which git ignores: they can
hold pictures of what somebody scanned.`;

const RESULTS = join(import.meta.dirname, '../results');

const REASONS: Readonly<Record<string, string>> = {
  'no-report': 'not a result of the phone test',
  damaged: 'incomplete, perhaps cut off by a messenger',
  'unknown-version': 'from another version of the phone test',
};

/** Fetched, not imported: projects here may not import an app. */
const loadReader = async (): Promise<ReportReader> => {
  const url = new URL(
    '../../docs/src/lib/phone-test-report.ts',
    import.meta.url,
  ).href;
  return (await import(url)) as ReportReader;
};

/** A file from somebody else must not steer the terminal. */
const plain = (text: string): string =>
  text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 300);

const printTable = (rows: readonly Row[]): void => {
  const names = Object.keys(rows[0] ?? {});
  const lines = [
    names,
    ...rows.map((row) => names.map((name) => row[name])),
  ].map((line) => line.map(plain));
  const widths = names.map((_, i) =>
    Math.max(...lines.map((line) => line[i].length)),
  );
  for (const line of lines) {
    console.log(
      line
        .map((cell, i) => cell.padEnd(widths[i]))
        .join('  ')
        .trimEnd(),
    );
  }
};

const findResults = async (): Promise<readonly string[]> =>
  (await readdir(RESULTS).catch(() => []))
    .filter((name) => /^stillscan-test-.*\.(html|txt)$/.test(name))
    .sort()
    .map((name) => join(RESULTS, name));

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { help: { type: 'boolean', short: 'h' } },
});

if (values.help) {
  console.log(HELP);
} else {
  const files = positionals.length > 0 ? positionals : await findResults();
  if (files.length === 0) {
    console.log(`No files in ${relative('.', RESULTS)}.\n\n${HELP}`);
  }
  const reader = await loadReader();
  const read = await Promise.all(
    files.map(async (file) => {
      const content = await readFile(file, 'utf8').catch(() => undefined);
      const result =
        content === undefined ? undefined : reader.readReport(content);
      if (!result?.success) {
        const reason = result ? REASONS[result.error] : 'cannot be opened';
        console.error(`${plain(basename(file))}: ${reason}`);
        process.exitCode = 1;
        return [];
      }
      const { report } = result;
      return [{ report, phone: reader.describePhone(report) }];
    }),
  );
  const phones = read.flat();
  if (phones.length > 0) {
    console.log('\nPhones\n');
    printTable(phones.map(({ phone }) => phone));
    // All files have the same steps in the same order.
    phones[0].report.steps.forEach((_, i) => {
      const rows = phones.map(({ report, phone }) => {
        const { Step: step, ...facts } = reader.describeStep(report.steps[i]);
        return { step, facts: { Phone: phone['Phone'], ...facts } };
      });
      console.log(`\n${rows[0].step}\n`);
      printTable(rows.map(({ facts }) => facts));
    });
    for (const { report, phone } of phones) {
      const notes = [
        ...reader.describeErrors(report),
        ...(report.remarks ? [`Remark: ${report.remarks}`] : []),
      ];
      if (notes.length > 0) {
        console.log(`\n${plain(phone['Phone'])}\n`);
        notes.forEach((note) => console.log(`- ${plain(note)}`));
      }
    }
  }
}
