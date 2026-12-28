import { defineConfig } from 'vitest/config';
import { browserTests } from '../../vitest.browser.shared.mts';

export default defineConfig(browserTests('detection', import.meta.dirname));
