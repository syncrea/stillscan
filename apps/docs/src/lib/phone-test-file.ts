/** Writes the result of the phone test into one file that needs nothing else: no script, no request, no other file. */
import {
  describeErrors,
  describePhone,
  describeStep,
  STEP_NAMES,
  type PhoneTestReport,
  type Row,
  type StepId,
} from './phone-test-report';

/** Two pictures of a scanned page as `data:` addresses. */
export interface StepPictures {
  readonly step: StepId;
  /** The whole page, made smaller. */
  readonly whole: string;
  /** A part of it with all its pixels. */
  readonly detail: string;
}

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
const embedJson = (value: unknown): string =>
  JSON.stringify(value).replaceAll('<', '\\u003c');

const definitions = (row: Row): string =>
  `<dl>${Object.entries(row)
    .map(
      ([name, value]) =>
        `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd></div>`,
    )
    .join('')}</dl>`;

const table = (rows: readonly Row[]): string => {
  const cells = (tag: 'th' | 'td', values: readonly string[]): string =>
    values.map((value) => `<${tag}>${escapeHtml(value)}</${tag}>`).join('');
  return `<div class="scroll" tabindex="0" role="group" aria-label="Table of the steps"><table>
<thead><tr>${cells('th', Object.keys(rows[0] ?? {}))}</tr></thead>
<tbody>${rows.map((row) => `<tr>${cells('td', Object.values(row))}</tr>`).join('\n')}</tbody>
</table></div>`;
};

const figure = ({ step, whole, detail }: StepPictures): string => {
  const name = escapeHtml(STEP_NAMES[step]);
  return `<section class="pictures"><h3>${name}</h3>
<figure><img src="${escapeHtml(whole)}" alt="${name}, whole page"><figcaption>The whole page, made smaller</figcaption></figure>
<figure><img src="${escapeHtml(detail)}" alt="${name}, a part of the page"><figcaption>A part of it at full size</figcaption></figure>
</section>`;
};

const STYLE = `:root{color-scheme:light dark;--bg:#f5f6fb;--raised:#e9ebf6;--line:#d5d9ec;--ink:#0e1233;--soft:#3d4368}
@media (prefers-color-scheme:dark){:root{--bg:#0b0e26;--raised:#151a3d;--line:#262d5c;--ink:#f1f3ff;--soft:#bcc3ea}}
*{box-sizing:border-box}
body{max-width:1480px;margin:0 auto;padding:32px 20px 64px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
h1,h2,h3{margin:0;line-height:1.15;letter-spacing:-.02em}
h1{font-size:30px}h2{margin-top:40px;font-size:22px}h3{font-size:17px}
p{margin:8px 0 0;color:var(--soft)}
dl{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:0 32px;margin:16px 0 0}
dl div{display:grid;grid-template-columns:9em minmax(0,1fr);gap:12px;padding:7px 0;border-bottom:1px solid var(--line)}
dt{color:var(--soft)}dd{margin:0;overflow-wrap:anywhere}
.scroll{margin-top:16px;overflow-x:auto}
table{border-collapse:collapse;font-size:14.5px;font-variant-numeric:tabular-nums}
th,td{padding:8px 16px 8px 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th,td{white-space:nowrap}
th{color:var(--soft);font-weight:500}
td:first-child{font-weight:600}
.remarks{white-space:pre-wrap;color:var(--ink);overflow-wrap:anywhere}
li{overflow-wrap:anywhere}
.pictures{display:grid;max-width:1100px;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:12px 24px;align-items:start;margin-top:24px}
.pictures h3{grid-column:1/-1}
figure{margin:0}img{display:block;max-width:100%;height:auto;border:1px solid var(--line)}
figcaption{margin-top:6px;color:var(--soft);font-size:14px}`;

/** The browser that opens the file is told to run and to fetch nothing. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

/** The whole file. Without pictures there is no picture data anywhere in it. */
export const buildResultFile = (
  report: PhoneTestReport,
  pictures: readonly StepPictures[] = [],
): string => {
  const { createdAt, remarks, steps } = report;
  const phone = describePhone(report);
  const errors = describeErrors(report);
  const day = `${createdAt.slice(0, 16).replace('T', ' ')} UTC`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`stillscan phone test: ${phone['Phone']}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(phone['Phone'])}</h1>
<p>stillscan phone test, ${escapeHtml(day)}. Please send this file to the person who gave you the link.</p>
${definitions(phone)}
<h2>Steps</h2>
${table(steps.map(describeStep))}
${remarks ? `<h2>Remarks</h2>\n<p class="remarks">${escapeHtml(remarks)}</p>` : ''}
<h2>Errors</h2>
${errors.length > 0 ? `<ul>${errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul>` : '<p>None.</p>'}
${pictures.length > 0 ? `<h2>Scanned pages</h2>\n${pictures.map(figure).join('\n')}` : ''}
<script type="application/json" id="report">${embedJson({ ...report, hasPictures: pictures.length > 0 })}</script>
</body>
</html>
`;
};

/**
 * The same as text, for browsers that can neither share nor save. Messengers
 * cut long texts, so it leaves out what every worker did when.
 */
export const buildResultText = (report: PhoneTestReport): string => {
  const phone = describePhone(report);
  const short: PhoneTestReport = {
    ...report,
    steps: report.steps.map((step) => ({
      ...step,
      hints: [],
      diagnostics: step.diagnostics.map((diagnostic) =>
        diagnostic.type === 'capture'
          ? {
              ...diagnostic,
              timeline: diagnostic.timeline.filter(
                ({ step: work }) => work === 'align' || work === 'score',
              ),
            }
          : diagnostic,
      ),
    })),
  };
  return [
    `stillscan phone test: ${phone['Phone']}, ${phone['Browser']}`,
    'Please send this whole text to the person who gave you the link.',
    '',
    JSON.stringify(short),
  ].join('\n');
};

/** `stillscan-test-iphone-14-2026-12-28-1405.html`. The time keeps two visits apart. */
export const resultFileName = (
  { phone }: Pick<PhoneTestReport, 'phone'>,
  now: Date,
): string => {
  const plain = (phone.model ?? phone.system)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
  const two = (value: number): string => String(value).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())];
  return `stillscan-test-${plain || 'phone'}-${day.join('-')}-${two(now.getHours())}${two(now.getMinutes())}.html`;
};
