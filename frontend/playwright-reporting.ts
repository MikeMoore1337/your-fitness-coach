import type { ReporterDescription } from '@playwright/test';

export function getPlaywrightReporters(): ReporterDescription[] {
  const nativeReporter: ReporterDescription = [process.env.CI ? 'github' : 'list'];
  const resultDirectory = process.env.ALLURE_RESULTS_DIR;
  if (!resultDirectory) return [nativeReporter];

  const reporter = process.env.ALLURE_PLAYWRIGHT_REPORTER_PATH ?? 'allure-playwright';
  return [
    nativeReporter,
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
