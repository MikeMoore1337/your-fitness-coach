import { defineConfig } from '@playwright/test';
import config from './playwright.cross-browser.config';
export default defineConfig(config, { use: { trace: { mode: 'on', screenshots: process.env.YFC_DIAG_SCREENSHOTS !== '0', snapshots: true, sources: true } } });
