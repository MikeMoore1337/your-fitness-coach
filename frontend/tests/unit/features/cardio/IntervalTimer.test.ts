import { describe, expect, it } from 'vitest';
import { intervalFacts } from '../../../../src/features/cardio/IntervalTimer';

describe('Фактические этапы', () => {
  const stages = [30, 15, 30, 15, 30, 15];
  it('не приписывает время до первой секунды или при переводе часов назад', () => {
    expect(intervalFacts(stages, -5000)).toEqual([]);
    expect(intervalFacts(stages, 999)).toEqual([]);
  });
  it('не добавляет следующий этап на границе', () => {
    expect(intervalFacts(stages, 30000)).toEqual([30]);
  });
  it('учитывает несколько пропущенных вызовов и неполный этап', () => {
    expect(intervalFacts(stages, 81250)).toEqual([30, 15, 30, 6]);
  });
  it('останавливается на последнем этапе', () => {
    expect(intervalFacts(stages, 86400000)).toEqual(stages);
  });
});
