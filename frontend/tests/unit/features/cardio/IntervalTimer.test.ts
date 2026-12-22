import { buildIntervalStages } from '../../../../src/features/cardio/intervalStages';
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

describe('План интервалов', () => {
  const plan = { rounds: 2, work: 30, rest: 15, warmup: 10, cooldown: 20, finalRest: false };
  it('отделяет разминку и заминку от кругов', () => {
    const stages = buildIntervalStages(plan);
    expect(stages.map((s) => [s.kind, s.round])).toEqual([
      ['warmup', null],
      ['work', 1],
      ['rest', 1],
      ['work', 2],
      ['cooldown', null],
    ]);
    expect(
      intervalFacts(
        stages.map((s) => s.seconds),
        89000,
      ),
    ).toEqual([10, 30, 15, 30, 4]);
  });
  it('сохраняет прежние три круга', () =>
    expect(
      buildIntervalStages({ ...plan, rounds: 3, warmup: 0, cooldown: 0, finalRest: true }).map(
        (s) => s.seconds,
      ),
    ).toEqual([30, 15, 30, 15, 30, 15]));
  it.each([
    { rounds: 0 },
    { rounds: 1.5 },
    { work: 0 },
    { rest: 3601 },
    { warmup: -1 },
    { rounds: 50 },
    { rounds: 10, work: 3600 },
  ])('отклоняет недопустимый план %o', (change) =>
    expect(() => buildIntervalStages({ ...plan, ...change })).toThrow(RangeError),
  );
});
