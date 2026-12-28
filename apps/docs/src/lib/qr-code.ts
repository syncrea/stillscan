import { encode } from 'uqr';

export interface QrCode {
  /** Modules per side, without the quiet zone. */
  readonly size: number;
  /** SVG path of the dark modules, one unit each. */
  readonly path: string;
}

/** Draws an address as a QR code while the site is built, so that visitors load no library for it. */
export const createQrCode = (address: string): QrCode => {
  const { data, size } = encode(address, { ecc: 'M', border: 0 });
  const path = data
    .flatMap((row, y) =>
      row.map((isDark, x) => (isDark ? `M${x} ${y}h1v1h-1z` : '')),
    )
    .join('');
  return { size, path };
};
