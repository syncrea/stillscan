import type { ErrorCode, Scanner } from '@syncrea/stillscan';

declare const scanner: Scanner;
declare const show: (text: string) => void;

// #region messages
const messages: Partial<Record<ErrorCode, string>> = {
  'permission-denied': 'Allow the camera in your browser settings.',
  'camera-in-use': 'Another app is using the camera.',
};
// #endregion

// #region result
const captured = await scanner.capture();

if (captured.success) {
  console.log(captured.value.id);
} else {
  const { code, detail } = captured.error;
  show(messages[code] ?? 'That did not work. Please try again.');
  console.warn(code, detail); // detail is for your log, never for people
}
// #endregion

// #region last-error
scanner.subscribe(({ lastError }) => {
  if (lastError === 'camera-ended') {
    show('The camera stopped. Your pages are still here.');
  }
});
// #endregion
