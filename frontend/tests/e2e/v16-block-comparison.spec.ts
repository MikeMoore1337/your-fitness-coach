import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, installTelegramHarness } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

const block = (id: number, month: number, duration = 14) => ({
  id,
  user_program_id: 77,
  title: `Рабочий блок ${id}`,
  start_date: `2026-${String(month).padStart(2, '0')}-01`,
  end_date: `2026-${String(month).padStart(2, '0')}-${String(duration).padStart(2, '0')}`,
  duration_days: duration,
  purpose: 'Силовая база',
  priority_muscle_ids: [],
  is_deload: false,
  status: 'completed',
  created_at: `2026-${String(month).padStart(2, '0')}-01T00:00:00`,
});

const blocks = [block(298, 9, 7), block(299, 10), block(300, 11), block(301, 12)];

function summary(id: number, sets: number, volume: number) {
  const selected = blocks.find((item) => item.id === id)!;
  return {
    block_id: id,
    title: selected.title,
    start_date: selected.start_date,
    end_date: selected.end_date,
    completed_workout_count: 6,
    working_session_count: 6,
    unverified_workout_count: 0,
    working_set_count: sets,
    volume_recorded_set_count: sets,
    external_load_volume_kg: volume,
  };
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [393, 1440]) {
    test(`compares completed blocks and handles incomplete evidence (${width}, ${theme})`, async ({
      browser,
      browserName,
    }, testInfo) => {
      const telegram = browserName === 'webkit' && width === 393;
      const page = await browser.newPage({
        viewport: { width, height: width === 393 ? 844 : 900 },
        hasTouch: width === 393,
        reducedMotion: 'reduce',
      });
      let releaseLoading: () => void = () => undefined;
      const loading = new Promise<void>((resolve) => {
        releaseLoading = resolve;
      });
      try {
        test.setTimeout(60_000);
        if (telegram) await installTelegramHarness(page, { colorScheme: theme });
        else await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        await installPlatformApi(page, { browserSession: !telegram, programHistory: 'many' });
        let visibleBlocks = blocks;
        let fail = false;
        await page.route('**/programs/assigned/77/blocks', (route) =>
          route.fulfill({ json: visibleBlocks }),
        );
        await page.route('**/programs/assigned/77/blocks/comparison?*', async (route) => {
          await loading;
          if (fail) {
            await route.fulfill({ status: 500, json: { detail: 'Ошибка сервиса' } });
            return;
          }
          const query = new URL(route.request().url()).searchParams;
          const baseline = Number(query.get('baseline_block_id'));
          const comparison = Number(query.get('comparison_block_id'));
          const mismatch = baseline === 298 && comparison === 299;
          const partial = baseline === 299 && comparison === 300;
          await route.fulfill({
            json: {
              baseline: summary(baseline, 36, 3200),
              comparison: {
                ...summary(comparison, 40, 3560),
                volume_recorded_set_count: partial ? 34 : 40,
              },
              comparable: !mismatch,
              volume_comparable: !mismatch && !partial,
              reason_keys: mismatch ? ['different_duration'] : [],
              working_set_count_change: mismatch ? null : 4,
              external_load_volume_kg_change: mismatch || partial ? null : 360,
            },
          });
        });
        await page.goto('/app?section=programs&view=manage&panel=operations');
        await page.locator('.program-history').getByText('Все этапы и изменения').click();
        const comparison = page.getByRole('region', { name: 'Сравнить блоки' });
        await expect(comparison.getByText('Собираем историю выбранных блоков…')).toBeVisible();
        await comparison.screenshot({ path: testInfo.outputPath('blocks-loading.png') });
        releaseLoading();
        await expect(comparison.getByText('Сопоставимые блоки')).toBeVisible();
        await expect(comparison.getByText('+360 кг')).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await comparison.screenshot({ path: testInfo.outputPath('blocks-result.png') });
        await comparison.getByLabel('Исходный блок').selectOption('298');
        await expect(comparison.getByText('Блоки несопоставимы')).toBeVisible();
        await expect(comparison.getByText('+360 кг')).toHaveCount(0);
        await comparison.screenshot({ path: testInfo.outputPath('blocks-mismatch.png') });
        await comparison.getByLabel('Исходный блок').selectOption('299');
        await expect(comparison.getByText('Объём записан не полностью')).toBeVisible();
        await expect(comparison.getByText('+4', { exact: true })).toBeVisible();
        await expect(comparison.getByText('+360 кг')).toHaveCount(0);
        await comparison.screenshot({ path: testInfo.outputPath('blocks-partial.png') });
        fail = true;
        await comparison.getByLabel('Исходный блок').selectOption('300');
        await expect(comparison.getByText('Не удалось загрузить сравнение.')).toBeVisible({
          timeout: 15_000,
        });
        await expect(comparison.getByText('+360 кг')).toHaveCount(0);
        await comparison.screenshot({ path: testInfo.outputPath('blocks-error.png') });
        visibleBlocks = [blocks[0]!];
        await page.reload();
        await page.locator('.program-history').getByText('Все этапы и изменения').click();
        await expect(comparison.getByText('Пока нечего сравнивать')).toBeVisible();
        await comparison.screenshot({ path: testInfo.outputPath('blocks-empty.png') });
      } finally {
        releaseLoading();
        await page.close();
      }
    });
  }
}
