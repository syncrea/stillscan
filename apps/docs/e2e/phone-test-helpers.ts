import { readFile } from 'node:fs/promises';

import { expect, type Page } from '@playwright/test';

import { readReport, type PhoneTestReport } from '../src/lib/phone-test-report';
import { button } from './helpers';

export const PHONE_TEST = '/phone-test/';

export interface SavedFile {
  readonly name: string;
  readonly path: string;
  readonly html: string;
  readonly report: PhoneTestReport;
}

/** Taps "Save the file" and reads what arrives. */
export const saveFile = async (page: Page): Promise<SavedFile> => {
  const waiting = page.waitForEvent('download');
  await button(page, 'Save the file').click();
  const download = await waiting;
  const path = await download.path();
  const html = await readFile(path, 'utf8');
  const read = readReport(html);
  if (!read.success) {
    throw new Error(`The file cannot be read: ${read.error}`);
  }
  return {
    name: download.suggestedFilename(),
    path,
    html,
    report: read.report,
  };
};

/** Starts the test and opens the camera for the first step. */
export const openFirstStep = async (page: Page): Promise<void> => {
  await page.goto(PHONE_TEST);
  await button(page, 'Start the test').click();
  await expect(
    page.getByRole('heading', { name: 'Put the page on the table' }),
  ).toBeFocused();
  await button(page, 'Open the camera').click();
};
