import { describe, expect, it } from 'vitest';
import { minorUnits } from '../../src/features/coach/CoachPractice';

describe('Стоимость сопровождения', () => {
  it.each([
    ['15 000', 1500000],
    ['0,01', 1],
    ['0.29', 29],
    ['21 474 836,47', 2147483647],
  ] as const)('переводит %s в копейки', (value, expected) => {
    expect(minorUnits(value)).toBe(expected);
  });

  it.each(['', '0', '-1', '0.001', '1e3', '21474836,48', '1,0.2'])(
    'отклоняет значение «%s»',
    (value) => expect(minorUnits(value)).toBeNull(),
  );
});
