import {
  comparisonPath,
  personalLocation,
} from '../../../../src/shared/navigation/comparisonRoute';
import { progressReportReturn } from '../../../../src/shared/navigation/routeContracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  inclusiveDays,
  nutritionPeriodForProgress,
  parseProgressSelection,
  parseProgressView,
  progressApiQuery,
  progressPath,
  progressPeriodOptions,
  progressReportPath,
  progressViewPath,
  selectionDateRange,
  validateCustomProgressRange,
} from '../../../../src/features/workouts/progressPeriods';

describe('progress period contract', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/app?section=progress');
  });

  it('normalizes supported preset aliases and keeps exact inclusive ranges', () => {
    expect(progressPeriodOptions.map((option) => option.label)).toEqual([
      '7 дней',
      '30 дней',
      '90 дней',
      'Свой период',
    ]);
    expect(parseProgressSelection('?progress_period=days_1')).toEqual({
      kind: 'preset',
      days: 30,
    });
    expect(parseProgressSelection('?period=year')).toEqual({ kind: 'preset', days: 30 });
    expect(selectionDateRange({ kind: 'preset', days: 7 }, '2026-09-02')).toEqual({
      dateFrom: '2026-08-27',
      dateTo: '2026-09-02',
    });
    expect(selectionDateRange({ kind: 'preset', days: 90 }, '2026-09-02')).toEqual({
      dateFrom: '2026-06-05',
      dateTo: '2026-09-02',
    });
    expect(progressApiQuery({ kind: 'preset', days: 7 })).toBe('?period_days=7');
    expect(nutritionPeriodForProgress({ kind: 'preset', days: 90 })).toEqual({
      period: 'days_90',
      dateFrom: '',
      dateTo: '',
    });
  });

  it('keeps custom dates in dashboard, API and report links', () => {
    const selection = { kind: 'custom' as const, dateFrom: '2024-02-29', dateTo: '2024-03-01' };
    expect(
      parseProgressSelection(
        '?progress_period=custom&progress_from=2024-02-29&progress_to=2024-03-01',
      ),
    ).toEqual(selection);
    expect(inclusiveDays(selection.dateFrom, selection.dateTo)).toBe(2);
    expect(progressApiQuery(selection)).toBe('?date_from=2024-02-29&date_to=2024-03-01');
    expect(progressReportPath(selection)).toBe(
      '/app/report?period=custom&date_from=2024-02-29&date_to=2024-03-01',
    );
    expect(
      progressPath(
        '?section=progress&progress_period=days_30&period=custom&nutrition_period=days_30&progress_from=old&date_from=old',
        selection,
      ),
    ).toBe(
      '/app?section=progress&progress_period=custom&progress_from=2024-02-29&progress_to=2024-03-01',
    );
  });

  it('validates empty, reversed, oversized and future custom ranges', () => {
    expect(validateCustomProgressRange('', '', '2026-09-02')).toBe(
      'Укажите дату начала и окончания.',
    );
    expect(validateCustomProgressRange('2026-09-03', '2026-09-02', '2026-09-02')).toBe(
      'Дата окончания не может быть раньше даты начала.',
    );
    expect(validateCustomProgressRange('2025-09-02', '2026-09-02', '2026-09-02')).toBeNull();
    expect(validateCustomProgressRange('2025-09-02', '2026-09-03', '2026-09-02')).toBe(
      'Период не может превышать 366 дней.',
    );
    expect(validateCustomProgressRange('2026-09-01', '2026-09-03', '2026-09-02')).toBe(
      'Нельзя выбрать будущую дату.',
    );
  });

  it('carries unequal A and B through report and back without forwarding other parameters', () => {
    const query =
      '?previous_from=2024-11-01&previous_to=2024-11-30&current_from=2024-12-31&current_to=2025-01-02';
    const source = comparisonPath(4, query, '2025-01-01', 542);
    const selection = { kind: 'custom', dateFrom: '2024-12-31', dateTo: '2025-01-02' } as const;
    const search = new URL(source, location.origin).search + '&client_id=82&return_to=evil';
    const report = new URL(progressReportPath(selection, 'overview', search), location.origin);
    expect(report.searchParams.has('client_id')).toBe(false);
    expect(report.searchParams.has('return_to')).toBe(false);
    const back = new URL(progressReportReturn(report.search, location.origin), location.origin);
    expect(parseProgressSelection(back.search)).toEqual(selection);
    expect(personalLocation(back.search)).toEqual({
      page: 4,
      query,
      point: '2025-01-01',
      position: 542,
    });
    expect(personalLocation(search + '&previous_from=2024-01-01').query).toBe('');
    expect(personalLocation('?compare=weight&current_from=2024-01-01').query).toBe('');
  });

  it.each(['2024-02-30', '2024-04-31', '2024-13-01', '2025-02-29', '2025-03-03'])(
    'rejects invalid or reversed intervals starting %s',
    (from) => {
      expect(
        parseProgressSelection(
          '?progress_period=custom&progress_from=' + from + '&progress_to=2025-03-01',
        ),
      ).toEqual({ kind: 'preset', days: 30 });
    },
  );

  it('keeps overview and detail routes in the same period state', () => {
    expect(parseProgressView('?section=progress')).toBe('overview');
    expect(parseProgressView('?section=progress&progress_view=nutrition')).toBe('nutrition');
    expect(parseProgressView('?section=progress&workout_id=42')).toBe('history');
    expect(parseProgressView('?section=progress', '#progress-body')).toBe('body');
    expect(
      progressViewPath(
        '?section=progress&progress_period=custom&progress_from=2026-01-01&progress_to=2026-01-30',
        'nutrition',
      ),
    ).toBe(
      '/app?section=progress&progress_period=custom&progress_from=2026-01-01&progress_to=2026-01-30&progress_view=nutrition',
    );
    expect(
      progressViewPath('?section=progress&progress_period=days_90&progress_view=body', 'overview'),
    ).toBe('/app?section=progress&progress_period=days_90');
  });
});

describe('report section return', () => {
  it('keeps the extreme progress section in the report URL', () => {
    expect(progressReportPath({ kind: 'preset', days: 90 }, 'history')).toBe(
      '/app/report?period=days_90&progress_view=history',
    );
  });
});
