import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, installTelegramHarness } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

const nextMonday = new Date();
nextMonday.setUTCDate(nextMonday.getUTCDate() + ((8 - nextMonday.getUTCDay()) % 7 || 7));
const nextWednesday = new Date(nextMonday);
nextWednesday.setUTCDate(nextWednesday.getUTCDate() + 2);

const workout = {
  id: 43,
  scheduled_date: nextMonday.toISOString().slice(0, 10),
  scheduled_time: '18:30:00',
  title: 'Тренировка A',
  status: 'planned',
  day_number: 1,
  week_number: 1,
};
const other = {
  ...workout,
  id: 44,
  title: 'Тренировка B',
  scheduled_date: nextWednesday.toISOString().slice(0, 10),
  scheduled_time: '10:00:00',
  day_number: 2,
};
const after = [
  { ...workout, scheduled_date: other.scheduled_date, scheduled_time: other.scheduled_time },
  { ...other, scheduled_date: workout.scheduled_date, scheduled_time: workout.scheduled_time },
];

for (const theme of ['dark', 'light'] as const) {
  for (const width of [393, 1440]) {
    test(`swap requires a new preview after stale confirmation (${width}, ${theme})`, async ({
      browser,
      browserName,
    }, testInfo) => {
      const telegram = browserName === 'webkit' && width === 393;
      const page = await browser.newPage({
        viewport: { width, height: width === 393 ? 844 : 900 },
        hasTouch: width === 393,
        reducedMotion: 'reduce',
      });
      let releaseApply: () => void = () => undefined;
      const applying = new Promise<void>((resolve) => {
        releaseApply = resolve;
      });
      try {
        if (telegram) await installTelegramHarness(page, { colorScheme: theme });
        else await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        await installPlatformApi(page, { browserSession: !telegram, programHistory: 'many' });
        let attempts = 0;
        let schedule = [workout, other];
        let candidateState: 'available' | 'empty' | 'error' = 'available';
        await page.route('**/workouts/schedule?*', (route) => route.fulfill({ json: schedule }));
        await page.route('**/workouts/schedule', (route) => route.fulfill({ json: schedule }));
        await page.route('**/workouts/43/schedule/swap/candidates', (route) =>
          candidateState === 'error'
            ? route.fulfill({ status: 500, json: { detail: 'Ошибка сервиса' } })
            : route.fulfill({ json: candidateState === 'empty' ? [] : [other] }),
        );
        await page.route('**/workouts/43/schedule/swap/preview', (route) =>
          route.fulfill({
            json: {
              ruleset_version: 'schedule-swap-v1',
              before: [workout, other],
              after,
              warnings: ['Проверьте доступность оборудования на обе даты.'],
              preview_token: (attempts ? 'b' : 'a').repeat(64),
            },
          }),
        );
        await page.route('**/workouts/43/schedule/swap/apply', async (route) => {
          attempts++;
          expect(route.request().postDataJSON()).toEqual({
            other_workout_id: 44,
            preview_token: (attempts === 1 ? 'a' : 'b').repeat(64),
          });
          if (attempts === 1)
            await route.fulfill({ status: 409, json: { detail: 'Расписание изменилось' } });
          else {
            await applying;
            schedule = after;
            await route.fulfill({ json: { workouts: after, revision_number: 4 } });
          }
        });
        await page.goto('/app?section=programs&workout_id=43');
        await page
          .locator('#workout-schedule-43')
          .getByRole('button', { name: 'Изменить план' })
          .click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Что сделать с этой тренировкой').selectOption('swap');
        await dialog.getByLabel('С какой тренировкой обменять').selectOption('44');
        await expectNoHorizontalOverflow(page);
        await dialog.screenshot({ path: testInfo.outputPath('swap-select.png') });
        await dialog.getByRole('button', { name: 'Предпросмотр обмена' }).click();
        await expect(dialog.getByRole('heading', { name: 'До и после' })).toBeFocused();
        await expect(dialog.getByText('Было', { exact: true })).toHaveCount(2);
        await expect(dialog.getByText('Будет', { exact: true })).toHaveCount(2);
        await dialog.screenshot({ path: testInfo.outputPath('swap-preview.png') });
        expect(attempts).toBe(0);
        await dialog.getByRole('button', { name: 'Подтвердить обмен' }).click();
        await expect(dialog.getByText(/Сформируйте новый предпросмотр/)).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Подтвердить обмен' })).toHaveCount(0);
        await dialog.screenshot({ path: testInfo.outputPath('swap-stale.png') });
        await dialog.getByRole('button', { name: 'Предпросмотр обмена' }).click();
        await dialog.getByRole('button', { name: 'Подтвердить обмен' }).click();
        await expect(dialog.getByRole('button', { name: 'Применяем…' })).toBeDisabled();
        await dialog.screenshot({ path: testInfo.outputPath('swap-confirm.png') });
        releaseApply();
        await expect(page.getByText('Обмен выполнен. Расписание обновлено')).toBeVisible();
        await expect(page.locator('#workout-schedule-43')).toContainText('10:00');
        await expect(page.locator('#workout-schedule-44')).toContainText('18:30');
        await expect(page.getByText('Загружаем текущую программу…')).toHaveCount(0);
        await page.locator('#workout-schedule-43').scrollIntoViewIfNeeded();
        await expect(page.getByText('Обмен выполнен. Расписание обновлено')).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('swap-success.png') });
        expect(attempts).toBe(2);
        candidateState = 'empty';
        await page
          .locator('#workout-schedule-43')
          .getByRole('button', { name: 'Изменить план' })
          .click();
        await dialog.getByLabel('Что сделать с этой тренировкой').selectOption('swap');
        await expect(dialog.getByText(/Нет доступной пары/)).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Предпросмотр обмена' })).toBeDisabled();
        await dialog.screenshot({ path: testInfo.outputPath('swap-no-candidate.png') });
        await dialog.getByRole('button', { name: 'Отмена' }).click();
        candidateState = 'error';
        await page
          .locator('#workout-schedule-43')
          .getByRole('button', { name: 'Изменить план' })
          .click();
        await dialog.getByLabel('Что сделать с этой тренировкой').selectOption('swap');
        await expect(dialog.getByText('Не удалось загрузить доступные тренировки.')).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Предпросмотр обмена' })).toBeDisabled();
        await dialog.screenshot({ path: testInfo.outputPath('swap-error.png') });
      } finally {
        releaseApply();
        await page.close();
      }
    });
  }
}
