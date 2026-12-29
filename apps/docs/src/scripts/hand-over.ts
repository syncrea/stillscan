/** Gets a file off the phone where it cannot be shared. */
import type { PhoneKind } from '../lib/phone';

/** A browser needs its time to save a large file. */
const KEEP_FILE = 60_000;

export const downloadFile = (file: File): void => {
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(file),
    download: file.name,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), KEEP_FILE);
};

/** Where the file is now, and what to do with it. */
export const saveHint = (kind: PhoneKind): string => {
  const next = 'Send it to the person who gave you the link.';
  return kind === 'iPhone' || kind === 'iPad'
    ? `If the phone asks, tap “Download”. The file is then in the app “Files”, under “Downloads”. ${next}`
    : kind === 'Android'
      ? `The file is in your downloads. Attach it to a message. ${next}`
      : `The file is in your downloads. ${next}`;
};
