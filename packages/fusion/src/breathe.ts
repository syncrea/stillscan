/**
 * Lets waiting messages through, such as an abort from the page. Awaiting a
 * settled promise is not enough for that, and timers wait at least 4 ms when
 * they follow each other.
 */
export const breathe = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(undefined);
  });
