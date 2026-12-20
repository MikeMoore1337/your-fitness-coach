import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, installTelegramHarness } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

const plateauReason = 'stable_submaximal_plateau_v1';

for (const theme of ['dark', 'light'] as const) {
  for (const width of [393, 1440]) {
    test(`progression reviews plateau and deload (${width}, ${theme})`, async ({
      browser,
      browserName,
    }, testInfo) => {
      const telegram = browserName === 'webkit' && width === 393;
      const page = await browser.newPage({
        viewport: { width, height: width === 393 ? 844 : 900 },
        hasTouch: width === 393,
        reducedMotion: 'reduce',
      });
      try {
        if (telegram) await installTelegramHarness(page, { colorScheme: theme });
        else await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        await installPlatformApi(page, { browserSession: !telegram, programHistory: 'many' });
        let writes = 0;
        await page.route('**/progression-proposals/**/review', async (route) => {
          writes++;
          await route.fulfill({ status: 500, json: { detail: 'Неожиданная запись' } });
        });
        await page.route('**/programs/assigned/77/progression-proposals', async (route) => {
          const date = '2026-12-20';
          const exercises = [
            {
              id: 11,
              title: 'Приседания',
              action: 'hold',
              reasons: [plateauReason],
              message: 'Нагрузка остаётся стабильной',
              detail: 'Три сопоставимые тренировки за 14 дней.',
              count: 3,
            },
            {
              id: 12,
              title: 'Жим лёжа',
              action: 'deload',
              reasons: [plateauReason, 'configured_plateau_deload_review_v1'],
              message: 'Проверьте параметры облегчённого блока',
              detail: 'Записанный RIR — 1. В плане заданы параметры разгрузки.',
              count: 3,
            },
            {
              id: 13,
              title: 'Тяга гантели',
              action: 'hold',
              reasons: ['insufficient_same_type_history'],
              message: 'Пока недостаточно данных',
              detail: 'Нужны полные сопоставимые тренировки.',
              count: 0,
            },
          ].map((item) => ({
            exercise_id: item.id,
            exercise_title: item.title,
            guidance: {
              ruleset_version: 'progression-guidance-v3',
              outcome: 'hold',
              message: item.message,
              detail: item.detail,
              suggested_weight: null,
              load_unit: 'kg',
              evidence: {
                target_reps_min: 8,
                target_reps_max: 10,
                prescribed_sets: 3,
                week_type: 'heavy',
                comparable_session_count: item.count,
                required_session_count: 3,
                working_set_count: item.count * 3,
                rir_recorded_set_count: item.count * 3,
                reason_keys: item.reasons,
                sessions: Array.from({ length: item.count }, (_, i) => ({
                  workout_id: 31 + i,
                  scheduled_date: `2026-12-${String(19 - i * 7).padStart(2, '0')}`,
                  working_set_count: 3,
                  load: 60,
                  load_unit: 'kg',
                  reps_min: 8,
                  reps_max: 9,
                  rir_recorded_set_count: 3,
                  rir_values: ['1', '1', '1'],
                  reached_failure: false,
                  completion_feedback: 'as_expected',
                })),
              },
              proposal: {
                proposal_id: String(item.id).padStart(64, '0'),
                rule_id: 'b'.repeat(64),
                rule_kind: 'double_progression',
                rule_snapshot: {},
                target_program_id: 77,
                target_revision_number: 4,
                target_exercise_id: item.id,
                target_workout_id: 943,
                current_weight: 60,
                proposed_weight: null,
                proposed_action: item.action,
                target_set_updates: [],
                source_evidence_ids: [],
                comparable_session_count: item.count,
                reason_codes: item.reasons,
                eligibility_status: 'review',
                requires_confirmation: true,
                ...(item.action === 'deload'
                  ? { deload_volume_percent: 60, deload_intensity_percent: 80 }
                  : {}),
              },
            },
          }));
          await route.fulfill({
            json: {
              target_program_id: 77,
              target_revision_number: 4,
              target_workout_id: 943,
              scheduled_date: date,
              exercises,
            },
          });
        });
        await page.goto('/app?section=programs&view=manage&panel=operations');
        const cards = page.locator('.progression-proposals__item');
        await expect(cards).toHaveCount(3);
        const plateauCard = cards.filter({ hasText: 'Приседания' });
        const deloadCard = cards.filter({ hasText: 'Жим лёжа' });
        const insufficientCard = cards.filter({ hasText: 'Тяга гантели' });
        await expect(
          plateauCard.getByText(/устойчивое плато в сопоставимых тренировках/),
        ).toBeVisible();
        await expect(deloadCard.getByText('60%', { exact: true })).toBeVisible();
        await expect(deloadCard.getByText('80%', { exact: true })).toBeVisible();
        await expect(insufficientCard.getByRole('button', { name: /Применить/ })).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
        const detailStyle = '#appBottomNav { visibility: hidden; }';
        await plateauCard.screenshot({
          path: testInfo.outputPath('progression-plateau.png'),
          style: detailStyle,
        });
        await deloadCard.screenshot({
          path: testInfo.outputPath('progression-deload.png'),
          style: detailStyle,
        });
        await insufficientCard.screenshot({
          path: testInfo.outputPath('progression-insufficient.png'),
          style: detailStyle,
        });
        await deloadCard
          .getByRole('button', { name: 'Открыть настройки блока' })
          .scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('progression-deload-viewport.png') });
        if (width === 393) {
          for (const compactWidth of [320, 360, 430]) {
            await page.setViewportSize({ width: compactWidth, height: 844 });
            await expectNoHorizontalOverflow(page);
          }
          await page.setViewportSize({ width, height: 844 });
        }
        await deloadCard.getByRole('button', { name: 'Открыть настройки блока' }).click();
        await expect(
          page.getByText('Облегчённая неделя перед следующим рабочим циклом').first(),
        ).toBeVisible();
        expect(writes).toBe(0);
      } finally {
        await page.close();
      }
    });
  }
}
