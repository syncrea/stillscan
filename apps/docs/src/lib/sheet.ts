/** One line of the invoice: what was done, and the price. */
export interface InvoiceLine {
  readonly label: string;
  readonly amount: string;
}

/**
 * The document in every picture on this site. The business, the address and
 * the amounts are made up.
 */
export const INVOICE_LINES: readonly InvoiceLine[] = [
  { label: 'Hecke schneiden, 6 Std.', amount: '468.00' },
  { label: 'Rasen vertikutieren', amount: '190.00' },
  { label: 'Laub entfernen', amount: '124.50' },
  { label: 'Winterschutz Rosen', amount: '86.00' },
  { label: 'Entsorgung Grüngut', amount: '45.00' },
  { label: 'MWST 8.1 %', amount: '73.99' },
];

/**
 * The sheet as markup, styled by `styles/sheet.css`. A string rather than a
 * component, because the sharing image script renders it too.
 */
export const SHEET_HTML = `<div class="sheet-head"><span class="sheet-logo"></span><p><b>Gartenbau Lindenhof</b><br>Musterweg 12<br>8000 Beispielstadt</p></div>
<p class="sheet-title">Rechnung 2041</p>
<p class="sheet-intro">Gartenpflege Herbst, ausgeführt am 14. Oktober.<br>Zahlbar innert 30 Tagen.</p>
${INVOICE_LINES.map(({ label, amount }) => `<p class="sheet-row"><span>${label}</span><span>${amount}</span></p>`).join('')}
<p class="sheet-row sheet-sum"><span>Total CHF</span><span>987.49</span></p>
<p class="sheet-foot">Vielen Dank für Ihren Auftrag. Fragen zur Rechnung beantworten wir gerne unter der Nummer auf der Rückseite.</p>`;
