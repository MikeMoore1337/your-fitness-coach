import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NutritionWeekSelector } from '../../../../src/features/nutrition/NutritionDiary';
import { addCalendarDays, dateInputValue } from '../../../../src/shared/dateTime';

afterEach(cleanup);

const next = () => screen.getByRole('button', { name: 'Следующая неделя' });
const offsets = Array.from({ length: 7 }, (_, index) => index);

describe('NutritionWeekSelector', () => {
  it.each(offsets.flatMap((today) => offsets.map((selected) => [today, selected])))(
    'returns to this week from any weekday (today %i, previous selection %i)',
    (current, previous) => {
      const today = addCalendarDays('2026-12-28', current);
      const selectedDate = addCalendarDays('2026-12-21', previous);
      const expected = addCalendarDays('2026-12-28', Math.min(current, previous));
      const onSelect = vi.fn();
      const { rerender } = render(
        <NutritionWeekSelector selectedDate={selectedDate} today={today} onSelect={onSelect} />,
      );
      expect(next()).toBeEnabled();
      fireEvent.click(next());
      expect(onSelect).toHaveBeenCalledWith(expected);
      rerender(<NutritionWeekSelector selectedDate={expected} today={today} onSelect={onSelect} />);
      expect(next()).toBeDisabled();
      expect(
        screen.getAllByRole('button').filter((button) => button.hasAttribute('disabled')),
      ).toHaveLength(7 - current);
      fireEvent.click(screen.getByRole('button', { name: 'Предыдущая неделя' }));
      expect(onSelect).toHaveBeenLastCalledWith(addCalendarDays(expected, -7));
    },
  );

  it.each([
    ['Pacific/Auckland', '2027-01-03T11:00:00Z'],
    ['America/Los_Angeles', '2027-01-04T08:00:00Z'],
  ])('opens the new week at local midnight in %s', (zone, midnight) => {
    const onSelect = vi.fn();
    const renderAt = (ms: number) => (
      <NutritionWeekSelector
        selectedDate="2027-01-03"
        today={dateInputValue(new Date(ms), zone)}
        onSelect={onSelect}
      />
    );
    const { rerender } = render(renderAt(Date.parse(midnight) - 1));
    expect(next()).toBeDisabled();
    rerender(renderAt(Date.parse(midnight)));
    fireEvent.click(next());
    expect(onSelect).toHaveBeenCalledWith('2027-01-04');
  });
});
