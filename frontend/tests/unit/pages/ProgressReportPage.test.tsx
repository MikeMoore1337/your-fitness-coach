import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProgressReportPage from '../../../src/pages/reports/ProgressReportPage';
import { NavigationProvider } from '../../../src/shared/navigation/router';
import { FeedbackProvider } from '../../../src/shared/ui/FeedbackProvider';
import { makeProgressReportFixture } from '../../fixtures/progress-report';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <NavigationProvider>
      <QueryClientProvider client={queryClient}>
        <FeedbackProvider>
          <ProgressReportPage />
        </FeedbackProvider>
      </QueryClientProvider>
    </NavigationProvider>,
  );
}

function installApi(report = makeProgressReportFixture()) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input).includes('/download-link')) {
      return new Response(
        JSON.stringify({
          url: 'https://app.your-fitness-coach.ru/api/v1/workouts/progress/report/file/signed',
          filename: 'progress-report-2026-08-01_2026-08-20.pdf',
          expires_at: '2026-08-29T19:05:00Z',
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify(report), { status: 200 });
  });
}

function makeBodyOnlyReport(summaryLineCount: 0 | 1 | 2) {
  const report = makeProgressReportFixture('empty');
  const populated = makeProgressReportFixture('full');
  const bodyTrend = populated.body.trends[0];
  if (summaryLineCount >= 1) {
    report.body = { ...report.body, trends: bodyTrend ? [bodyTrend] : [] };
  }
  if (summaryLineCount >= 2) {
    report.training = { ...report.training, planned_workouts: 1, completed_workouts: 1 };
  }
  return report;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/app/report?period=days_30');
  Object.defineProperty(window, 'Telegram', { configurable: true, value: undefined });
});

describe('ProgressReportPage', () => {
  it.each([0, 1, 2] as const)(
    'renders exactly the factual summary items for the %s-line state',
    async (summaryLineCount) => {
      installApi(makeBodyOnlyReport(summaryLineCount));
      renderPage();

      await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });
      const summary = document.querySelector('.progress-report-factual-summary');
      expect(summary).not.toBeNull();
      expect(summary?.querySelectorAll('dl > div')).toHaveLength(summaryLineCount);
      expect(summary?.textContent).not.toContain('custom:');
    },
  );

  it('показывает все изменения программы за один день', async () => {
    const report = makeProgressReportFixture();
    report.program!.status = 'paused';
    report.program!.changes = [
      { changed_on: '2026-08-08', change_kind: 'program_lifecycle' },
      { changed_on: '2026-08-08', change_kind: 'program_restarted' },
      { changed_on: '2026-08-08', change_kind: 'program_lifecycle' },
    ];
    installApi(report);
    renderPage();
    expect(await screen.findByText(/Программа запущена заново/)).toBeVisible();
    expect(screen.getAllByText(/Изменён статус программы/)).toHaveLength(2);
    expect(screen.getByText(/приостановлена/)).toBeVisible();
  });

  it('shows factual report sections and invokes browser print outside TMA', async () => {
    installApi();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Отчёт о прогрессе' })).toBeVisible();
    expect(screen.getByText('84')).toBeVisible();
    expect(screen.getByText(/Москв/)).toBeVisible();
    expect(document.querySelector('.progress-report-document')).not.toHaveTextContent(
      'Europe/Moscow',
    );
    expect(screen.getByRole('heading', { name: 'Фактическая сводка' })).toBeVisible();
    expect(screen.getByText('Тренировки — Данных достаточно для оценки')).toBeVisible();
    expect(screen.getByText('Питание — Данных достаточно для оценки')).toBeVisible();
    expect(screen.getByText('Замеры тела — Данных достаточно для оценки')).toBeVisible();
    expect(screen.getAllByText('Живот').length).toBeGreaterThan(0);
    expect(screen.getByText(/Живот: 84 см/)).toBeVisible();
    expect(screen.getByRole('table', { name: 'Таблица замеров массы' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Сон и настроение' })).toBeVisible();
    expect(screen.getByText(/заметки не включены в агрегаты, PDF и доступ тренера/)).toBeVisible();
    expect(screen.getByText(/Пропущенный или неполный день/)).toBeVisible();
    expect(screen.getByText(/не медицинская оценка/)).toBeVisible();
    expect(screen.getByText('Тренер', { exact: true })).toBeVisible();
    expect(screen.getByText(/статус: активна/)).toBeVisible();
    expect(screen.getByText('Рекомендация:', { exact: true })).toBeVisible();
    expect(document.querySelector('.progress-report-document')?.textContent).not.toContain(
      'adherence-v1',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Печать / Сохранить как PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('validates and persists a custom period and managed client subject', async () => {
    window.history.replaceState(null, '', '/app/report?period=days_30&client_id=73');
    installApi();
    renderPage();
    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });

    fireEvent.click(screen.getByRole('tab', { name: 'Свой период' }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '2026-08-01' } });
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '2026-08-20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Показать период' }));

    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/v1/coach/clients/73/progress-report?period=custom&date_from=2026-08-01&date_to=2026-08-20',
        expect.anything(),
      );
      expect(window.location.search).toContain('client_id=73');
      expect(window.location.search).toContain('date_from=2026-08-01');
    });
  });

  it.each([
    ['days_7', '7 дней'],
    ['days_30', '30 дней'],
    ['days_90', '90 дней'],
    ['current_month', 'Этот месяц'],
    ['previous_month', 'Прошлый месяц'],
  ] as const)('requests the canonical API range for %s', async (period, label) => {
    installApi();
    renderPage();
    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });
    if (period !== 'days_30') {
      vi.mocked(globalThis.fetch).mockClear();
      fireEvent.click(screen.getByRole('tab', { name: label }));
    }

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        `/api/v1/workouts/progress/report?period=${period}`,
        expect.anything(),
      ),
    );
    expect(window.location.search).toContain(`period=${period}`);
  });

  it('keeps canonical numbers and distinguishes missing values from zero', async () => {
    installApi();
    renderPage();

    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });
    expect(document.querySelector('[aria-labelledby="report-training-title"]')).toHaveTextContent(
      /9.*1.*48\s?620 кг/s,
    );
    expect(document.querySelector('.progress-report-cardio')).toHaveTextContent(
      '5 завершено · 178 мин',
    );
    expect(document.querySelector('.progress-report-section--nutrition')).toHaveTextContent(
      /24 из 30.*2\s?184 ккал · 22 из 30 дней.*158 г · 22 из 30 дней.*72 г · 22 из 30 дней.*226 г · 22 из 30 дней/s,
    );

    cleanup();
    vi.restoreAllMocks();
    installApi(makeProgressReportFixture('empty'));
    renderPage();
    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });
    expect(document.querySelector('[aria-labelledby="report-training-title"]')).toHaveTextContent(
      'Нет данных кг',
    );
    expect(document.querySelector('.progress-report-cardio')).toHaveTextContent(
      '0 завершено · 0 мин',
    );
  });

  it('refuses to print a response from another date range', async () => {
    window.history.replaceState(
      null,
      '',
      '/app/report?period=custom&date_from=2024-12-30&date_to=2025-01-02',
    );
    installApi();
    renderPage();
    expect(await screen.findByText(/В отчёте другой период/)).toBeVisible();
    expect(screen.getByRole('button', { name: /Печать/ })).toBeDisabled();
  });

  it('hands a short-lived PDF file to native Telegram download', async () => {
    window.history.replaceState(
      null,
      '',
      '/app/report?period=custom&date_from=2026-08-01&date_to=2026-08-20&client_id=73',
    );
    const downloadFile = vi.fn(
      (_params: { url: string; file_name: string }, callback: (accepted: boolean) => void) =>
        callback(true),
    );
    Object.defineProperty(window, 'Telegram', {
      configurable: true,
      value: { WebApp: { initData: 'signed-test-data', downloadFile } },
    });
    installApi({
      ...makeProgressReportFixture(),
      period_start: '2026-08-01',
      period_end: '2026-08-20',
    });
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderPage();
    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });

    fireEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }));

    await waitFor(() =>
      expect(downloadFile).toHaveBeenCalledWith(
        {
          url: 'https://app.your-fitness-coach.ru/api/v1/workouts/progress/report/file/signed',
          file_name: 'progress-report-2026-08-01_2026-08-20.pdf',
        },
        expect.any(Function),
      ),
    );
    expect(screen.getByText('Telegram открыл сохранение PDF.')).toBeVisible();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/v1/coach/clients/73/progress-report/download-link?period=custom&date_from=2026-08-01&date_to=2026-08-20',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(print).not.toHaveBeenCalled();
  });

  it('keeps an actionable signed PDF link when native Telegram download is unavailable', async () => {
    Object.defineProperty(window, 'Telegram', {
      configurable: true,
      value: { WebApp: { initData: 'signed-test-data' } },
    });
    installApi();
    renderPage();
    await screen.findByRole('heading', { name: 'Отчёт о прогрессе' });

    fireEvent.click(screen.getByRole('button', { name: 'Скачать PDF' }));

    expect(await screen.findByText('Откройте готовый PDF по ссылке.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Скачать PDF' })).toHaveAttribute(
      'href',
      'https://app.your-fitness-coach.ru/api/v1/workouts/progress/report/file/signed',
    );
  });
});
