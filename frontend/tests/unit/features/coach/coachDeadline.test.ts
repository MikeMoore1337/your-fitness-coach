import { describe, expect, it } from 'vitest';
import { appointmentLabel, deadlineLabel } from '../../../../src/features/coach/coachDeadline';

describe('рабочий день тренера', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  it.each([
    [null, 'Без срока'],
    ['', 'Без срока'],
    ['–', 'Срок недоступен'],
    ['2026-12-31T11:59:00Z', 'Просрочено · Сегодня, 14:59'],
    ['2026-12-31T13:30:00Z', 'Сегодня, 16:30'],
    ['2026-12-31T21:15:00Z', 'Завтра, 00:15'],
  ])('отображает срок %s', (value, expected) =>
    expect(deadlineLabel(value, 'Europe/Moscow', now)).toBe(expected),
  );
  it('относит один и тот же срок к дню в текущем поясе', () => {
    const value = '2027-01-01T00:15:00+03:00';
    expect(deadlineLabel(value, 'Europe/Berlin', now)).toBe('Сегодня, 22:15');
    expect(deadlineLabel(value, 'Asia/Tokyo', now)).toBe('Завтра, 06:15');
    expect(deadlineLabel('2027-01-08T11:30:00Z', 'Europe/Moscow', now)).toMatch(
      /8 янв.*2027.*14:30/,
    );
    expect(deadlineLabel('2026-12-20T13:00:00Z', 'Europe/Moscow', now)).toMatch(
      /Просрочено · 20 дек.*16:00/,
    );
  });
  it('использует сохранённый момент при смене года и переводе часов', () => {
    expect(appointmentLabel('2026-12-31T22:30:00Z', 'Europe/Moscow')).toMatch(
      /1 января 2027.*01:30/,
    );
    expect(appointmentLabel('2027-03-28T00:30:00Z', 'Europe/Berlin')).toMatch(
      /28 марта 2027.*01:30/,
    );
    expect(appointmentLabel('2027-03-28T01:30:00Z', 'Europe/Berlin')).toMatch(
      /28 марта 2027.*03:30/,
    );
    for (const h of ['00', '01'])
      expect(appointmentLabel('2027-10-31T' + h + ':30:00Z', 'Europe/Berlin')).toMatch(
        /31 октября 2027.*02:30/,
      );
  });
});
