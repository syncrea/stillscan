/** What the pages of the lab share. */

export const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`#${id} is missing`);
  }
  return found as T;
};

export const describeDevice = (): unknown => {
  const { hardwareConcurrency, userAgent } = navigator;
  // Chrome only, and coarse on purpose.
  const { deviceMemory } = navigator as { readonly deviceMemory?: number };
  return {
    userAgent,
    cores: hardwareConcurrency,
    memoryGigabytes: deviceMemory ?? 'not available',
    screen: `${screen.width} x ${screen.height} at ${devicePixelRatio}`,
    isCrossOriginIsolated: crossOriginIsolated,
  };
};

/** JavaScript heap only. Bitmaps live elsewhere, so this mostly shows that they do not count here. */
export const heapMegabytes = (): number | string => {
  const { memory } = performance as {
    readonly memory?: { readonly usedJSHeapSize: number };
  };
  return memory ? Math.round(memory.usedJSHeapSize / 1e6) : 'not available';
};

/** Saves a report on the computer. Resolves with what to tell the person. */
export const sendReport = async (report: unknown): Promise<string> => {
  try {
    const response = await fetch('/api/results', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
    });
    return response.ok
      ? `Saved on the computer as ${await response.text()}.`
      : `Saving failed (HTTP ${response.status}). Use the copy button.`;
  } catch (error) {
    return `Saving failed (${String(error)}). Use the copy button.`;
  }
};

/** Copies the text of a field. Resolves with what to tell the person. */
export const copyText = async (field: HTMLTextAreaElement): Promise<string> => {
  try {
    await navigator.clipboard.writeText(field.value);
    return 'Copied.';
  } catch {
    // Some browsers refuse on a page with a self-signed certificate.
    field.select();
    return 'Copying was refused. The text is selected; copy it by hand.';
  }
};
