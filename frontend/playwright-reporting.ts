import type { ReporterDescription } from '@playwright/test';

export function getPlaywrightReporters(): ReporterDescription[] {
  const nativeReporter: ReporterDescription = [process.env.CI ? 'github' : 'list'];
  const receiptReporter = process.env.YFC_E2E_RECEIPT_REPORTER;
  const reporters: ReporterDescription[] = [nativeReporter];
  if (receiptReporter) reporters.push([receiptReporter]);
  const resultDirectory = process.env.ALLURE_RESULTS_DIR;
  if (!resultDirectory) return reporters;

  const reporter = process.env.ALLURE_PLAYWRIGHT_REPORTER_PATH ?? 'allure-playwright';
  return [
    ...reporters,
    [
      reporter,
      {
        resultsDir: resultDirectory,
        // Keep named steps and attachments, but omit verbose automatic Playwright steps in weekly.
        detail: !process.env.YFC_CROSS_BROWSER_PROJECT && !process.env.YFC_ALLURE_COMPACT_STEPS,
      },
    ],
  ];
}
