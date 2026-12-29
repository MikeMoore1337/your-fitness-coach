import type {
  Exercise,
  ProgramTemplate,
  UserProfile,
  UserProfileUpdate,
} from '../../shared/api/types';
import { equipmentAvailability, type EquipmentProfile } from '../equipment/equipmentProfileState';
import { localizedEquipmentList } from '../../shared/equipmentLabels';
import { templateWeekCycle } from './programPreviewFacts';

export const goals = [
  {
    value: 'muscle_gain',
    label: 'Набрать мышечную массу',
    hint: 'Сосредоточиться на росте мышц',
    icon: 'exercise',
  },
  {
    value: 'fat_loss',
    label: 'Снизить вес',
    hint: 'Постепенно снижать массу тела',
    icon: 'body-weight',
  },
  {
    value: 'maintenance',
    label: 'Поддерживать форму',
    hint: 'Сохранить привычную активность',
    icon: 'nav-today',
  },
  {
    value: 'recomposition',
    label: 'Изменить состав тела',
    hint: 'Менять соотношение мышц и жира без цели по весу',
    icon: 'body-measurement',
  },
] as const;
export const levels = [
  { value: 'beginner', label: 'Начальный', hint: 'Начинаю осваивать основные движения' },
  { value: 'intermediate', label: 'Средний', hint: 'Знаю технику и регулярно тренируюсь' },
  { value: 'advanced', label: 'Продвинутый', hint: 'Самостоятельно планирую нагрузку' },
] as const;
export const programGoals = [...goals, { value: 'strength', label: 'Увеличить силу' }];
export const preferences = ['goal', 'level', 'workouts_per_week'] as const;
export type Preference = (typeof preferences)[number];
export type Answers = Pick<UserProfileUpdate, Preference>;

export function label(key: Preference, value?: string | number | null) {
  if (key === 'workouts_per_week') return value ? value + ' в неделю' : 'Частота не указана';
  return (
    (key === 'goal' ? programGoals : levels).find((item) => item.value === value)?.label ??
    (key === 'goal' ? 'Цель не указана' : 'Уровень не указан')
  );
}
export function preferencePatch(profile: UserProfile | null | undefined, answers: Answers) {
  const changes: Answers = {};
  if (
    answers.goal &&
    answers.goal !== profile?.goal &&
    goals.some((item) => item.value === answers.goal)
  )
    changes.goal = answers.goal;
  if (
    answers.level &&
    answers.level !== profile?.level &&
    levels.some((item) => item.value === answers.level)
  )
    changes.level = answers.level;
  const n = answers.workouts_per_week;
  if (n && n !== profile?.workouts_per_week && Number.isInteger(n) && n >= 1 && n <= 8)
    changes.workouts_per_week = n;
  return changes;
}
export function sessionsPerWeek(template: ProgramTemplate) {
  const value = template.program_metadata?.days_per_week;
  return !templateWeekCycle(template) &&
    template.days.length <= 7 &&
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 7
    ? value
    : null;
}
export function plannedWeeks(template: ProgramTemplate) {
  return templateWeekCycle(template) || template.default_duration_weeks > 1
    ? template.default_duration_weeks
    : 4;
}
export function matchesPreferences(
  template: ProgramTemplate,
  profile: UserProfile | null | undefined,
) {
  return Boolean(
    template.is_example &&
    template.days.length &&
    profile?.goal &&
    profile.level &&
    profile.workouts_per_week &&
    template.goal === profile.goal &&
    template.level === profile.level &&
    sessionsPerWeek(template) === profile.workouts_per_week,
  );
}
export function templateRequirements(
  template: ProgramTemplate,
  profile: UserProfile | null | undefined,
  items: Map<number, Exercise>,
  active?: EquipmentProfile | null,
) {
  const avoided = profile?.training_preferences?.avoided_exercises ?? [];
  const movements = template.days.flatMap((day) => day.exercises);
  const equipment = new Set<string>();
  const source = localizedEquipmentList(template.program_metadata?.equipment);
  if (source !== 'Нет данных') equipment.add(source);
  let blocked = false;
  let unknown = !active;
  for (const { exercise_id } of movements) {
    const item = items.get(exercise_id);
    if (item?.equipment === 'Турник' || item?.equipment === 'Брусья') equipment.add(item.equipment);
    if (avoided.some((avoid) => avoid.exercise_id === exercise_id))
      return {
        blocked: true,
        note: 'В программе есть упражнения, которые вы исключили.',
        equipment: [...equipment].join(', '),
      };
    if (!item || !active) {
      unknown = true;
      continue;
    }
    const status = equipmentAvailability(item, active);
    if (status === 'unavailable') blocked = true;
    if (status === 'unknown') unknown = true;
  }
  return {
    blocked,
    note: blocked
      ? 'Части инвентаря нет в выбранном профиле.'
      : unknown
        ? 'Наличие инвентаря не проверено.'
        : 'Инвентарь совпадает с выбранным профилем.',
    equipment: [...equipment].join(', ') || 'Инвентарь не указан',
  };
}
