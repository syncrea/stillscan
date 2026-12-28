// Shared drawing for the mockups: the mark, the fictional sheet, and perspective.
const mark = (size, page = 'currentColor', ghost = 'currentColor') => `
<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="display:block">
<g stroke="${ghost}" stroke-width="1.5" stroke-linejoin="round"><path d="M9.75 3.25h9v14h-9z" transform="rotate(-26 19.5 18)" opacity=".5"/>
<path d="M9.75 3.25h9v14h-9z" transform="rotate(-13 19.5 18)" opacity=".8"/></g>
<rect x="9" y="2.5" width="10.5" height="15.5" rx=".9" fill="${page}"/></svg>`;
const sheet =
  () => `<div class="sheet"><div style="display:flex;justify-content:space-between"><div class="logo"></div>
<div style="text-align:right"><b>Gartenbau Lindenhof</b><br>Musterweg 12<br>8000 Beispielstadt</div></div>
<div class="t">Rechnung 2041</div><p>Gartenpflege Herbst, ausgeführt am 14. Oktober.<br>Zahlbar innert 30 Tagen.</p><div style="height:20px"></div>
${[
  ['Hecke schneiden, 6 Std.', '468.00'],
  ['Rasen vertikutieren', '190.00'],
  ['Laub entfernen', '124.50'],
  ['Winterschutz Rosen', '86.00'],
  ['Entsorgung Grüngut', '45.00'],
]
  .map((r) => `<div class="row"><span>${r[0]}</span><span>${r[1]}</span></div>`)
  .join('')}
<div class="row"><span>MWST 8.1 %</span><span>73.99</span></div><div class="row sum"><span>Total CHF</span><span>987.49</span></div>
<div style="position:absolute;left:36px;right:36px;bottom:34px;color:#555a70">Vielen Dank für Ihren Auftrag. Fragen zur Rechnung beantworten wir gerne unter der Nummer auf der Rückseite.</div></div>`;
// Homography from a w x h box to 4 corners, as a CSS matrix3d.
const solve = (A, b) => {
  const n = b.length;
  A = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i; j < n; j++)
      if (Math.abs(A[j][i]) > Math.abs(A[p][i])) p = j;
    [A[i], A[p]] = [A[p], A[i]];
    for (let j = 0; j < n; j++)
      if (j !== i) {
        const f = A[j][i] / A[i][i];
        for (let k = i; k <= n; k++) A[j][k] -= f * A[i][k];
      }
  }
  return A.map((r, i) => r[n] / r[i]);
};
const warp = (el, q, w = 420, h = 594) => {
  const s = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
    A = [],
    b = [];
  s.forEach(([x, y], i) => {
    const [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  });
  const m = solve(A, b);
  el.style.cssText += `;position:absolute;left:0;top:0;transform-origin:0 0;transform:matrix3d(${m[0]},${m[3]},0,${m[6]},${m[1]},${m[4]},0,${m[7]},0,0,1,0,${m[2]},${m[5]},0,1)`;
};
const outline = (q, stroke, width = 2, extra = '') =>
  `<polygon points="${q.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" ${extra}/>`;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const jitter = (q, a) => {
  const dx = rnd() * a,
    dy = rnd() * a;
  return q.map(([x, y]) => [
    x + dx + rnd() * a * 0.5,
    y + dy + rnd() * a * 0.5,
  ]);
};
// Desk scene: sheet warped into q, shaky outlines, final outline with corners.
const scene = (
  el,
  q,
  { ghosts = 7, amp = 46, line = '#ff5b35', corners = true, final = true } = {},
) => {
  const W = el.clientWidth,
    H = el.clientHeight;
  const d = document.createElement('div');
  d.innerHTML = sheet();
  const s = d.firstChild;
  el.append(s);
  warp(s, q);
  s.style.filter = 'drop-shadow(0 18px 24px rgba(5,8,50,.35))';
  const g = Array.from({ length: ghosts }, (_, i) =>
    outline(
      jitter(q, amp * (1 - i / (ghosts + 2))),
      '#fff',
      1.5,
      `opacity="${0.25 + i * 0.08}"`,
    ),
  ).join('');
  el.insertAdjacentHTML(
    'beforeend',
    `<svg style="position:absolute;inset:0" width="${W}" height="${H}">${g}${final ? outline(q, line, 3) : ''}${final && corners ? q.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="#fff" stroke="${line}" stroke-width="3"/>`).join('') : ''}</svg>`,
  );
};
// Simulated crop: one noisy, blurred low-resolution frame, or the mean of n.
const crop = (cv, n) => {
  const w = cv.width,
    h = cv.height,
    k = 3,
    sw = (w / k) | 0,
    sh = (h / k) | 0,
    acc = new Float32Array(sw * sh);
  const t = new OffscreenCanvas(sw, sh),
    c = t.getContext('2d', { willReadFrequently: true });
  for (let f = 0; f < n; f++) {
    c.fillStyle = '#d9d7d2';
    c.fillRect(0, 0, sw, sh);
    c.fillStyle = '#33343d';
    c.filter = 'blur(.35px)';
    c.font = '500 11px Geist';
    [
      'Rasen vertikutieren   190.00',
      'Laub entfernen        124.50',
      'Winterschutz Rosen     86.00',
    ].forEach((l, i) => {
      const [a, b] = l.split(/ {2,}/);
      c.textAlign = 'left';
      c.fillText(a, 10, 22 + i * 20);
      c.textAlign = 'right';
      c.fillText(b, sw - 10, 22 + i * 20);
    });
    const d = c.getImageData(0, 0, sw, sh).data;
    for (let i = 0; i < acc.length; i++)
      acc[i] += Math.max(
        0,
        Math.min(255, d[i * 4] + (rnd() + rnd() + rnd()) * 62),
      );
  }
  const o = c.createImageData(sw, sh);
  for (let i = 0; i < acc.length; i++) {
    let v = acc[i] / n;
    o.data[i * 4] = o.data[i * 4 + 1] = o.data[i * 4 + 2] = v;
    o.data[i * 4 + 3] = 255;
  }
  c.filter = 'none';
  c.putImageData(o, 0, 0);
  const x = cv.getContext('2d');
  x.imageSmoothingEnabled = true;
  x.drawImage(t, 0, 0, w, h);
};
