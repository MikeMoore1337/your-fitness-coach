import { describe, it, expect } from 'vitest';
import type { Exercise, ProgramTemplate, UserProfile } from '../../../../src/shared/api/types';
import {
  matchesPreferences,
  preferencePatch,
  sessionsPerWeek,
  templateRequirements,
} from '../../../../src/features/programs/programDiscoveryFacts';

const athlete: UserProfile = {
  goal: 'muscle_gain',
  level: 'beginner',
  workouts_per_week: 3,
  timezone: 'Europe/Moscow',
};
const template = {
  goal: 'muscle_gain',
  level: 'beginner',
  is_example: true,
  days: [{ exercises: [{ exercise_id: 19 }] }],
  program_metadata: { days_per_week: 3 },
} as unknown as ProgramTemplate;

describe('first program', () => {
  it('writes only explicit choices and keeps confirmed values, including frequencies outside the quick picker', () => {
    expect(
      preferencePatch({ ...athlete, level: null }, { level: 'beginner', workouts_per_week: 3 }),
    ).toEqual({ level: 'beginner' });
    expect(preferencePatch(null, {})).toEqual({});
    expect(preferencePatch(athlete, { goal: 'maintenance' })).toEqual({ goal: 'maintenance' });
    expect(preferencePatch({ ...athlete, workouts_per_week: 12 }, { goal: 'muscle_gain' })).toEqual(
      {},
    );
    for (const n of [0, 1.5, 9])
      expect(preferencePatch(null, { workouts_per_week: n })).toEqual({});
  });
  it('requires all three fields and explicit weekly frequency, independent of cycle length', () => {
    expect(matchesPreferences(template, athlete)).toBe(true);
    for (const change of [
      { level: 'advanced' },
      { goal: 'recomposition' },
      { workouts_per_week: 2 },
      { goal: null },
    ])
      expect(matchesPreferences(template, { ...athlete, ...change })).toBe(false);
    expect(sessionsPerWeek({ ...template, program_metadata: null })).toBeNull();
    expect(
      matchesPreferences(
        {
          ...template,
          days: Array(8).fill(template.days[0]),
          program_metadata: { days_per_week: 8 },
        },
        { ...athlete, workouts_per_week: 8 },
      ),
    ).toBe(false);
    expect(matchesPreferences({ ...template, is_example: false }, athlete)).toBe(false);
  });
  it('reports simultaneous restrictions per movement and separates unknown data from mismatches', () => {
    const plan = {
      ...template,
      days: [
        {
          ...template.days[0]!,
          title: 'Вторник',
          exercises: [{ ...template.days[0]!.exercises[0]!, exercise_title: 'Подтягивания' }],
        },
      ],
    };
    const home = { id: 'home', name: 'Дом', equipment_ids: [] };
    const items = new Map([[19, { id: 19, required_equipment_ids: ['pullup_bar'] } as Exercise]]);
    const result = templateRequirements(
      plan,
      {
        ...athlete,
        workouts_per_week: 4,
        goal: 'maintenance',
        level: 'advanced',
        training_preferences: { avoided_exercises: [{ exercise_id: 19 }] },
      },
      items,
      home,
    );
    expect(result.restrictions).toEqual([
      expect.stringMatching(/Вторник.*Подтягивания.*исключено/),
      expect.stringMatching(/Дом.*Турник/),
    ]);
    expect(result.differences).toEqual([
      expect.stringMatching(/Цель/),
      expect.stringMatching(/Уровень/),
      expect.stringMatching(/3.*4/),
    ]);
    expect(templateRequirements(plan, athlete, new Map(), home)).toMatchObject({
      blocked: false,
      unknown: true,
      differences: [],
    });
    expect(
      templateRequirements(plan, athlete, items, { ...home, equipment_ids: ['pullup_bar'] }),
    ).toMatchObject({ blocked: false, unknown: false, restrictions: [], differences: [] });
  });
  it('excludes avoided exercises and distinguishes missing from unavailable equipment', () => {
    const items = new Map([[19, { id: 19, required_equipment_ids: ['bench'] } as Exercise]]);
    const unavailable = templateRequirements(template, athlete, items, {
      id: 'home',
      name: 'Дом',
      equipment_ids: [],
    });
    expect(unavailable.blocked).toBe(true);
    expect(templateRequirements(template, athlete, items).note).toMatch(/не проверено/);
    expect(
      templateRequirements(
        template,
        { ...athlete, training_preferences: { avoided_exercises: [{ exercise_id: 19 }] } },
        items,
      ).blocked,
    ).toBe(true);
  });
});
