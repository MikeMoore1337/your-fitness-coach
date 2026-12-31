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
  const equipment = new Set<string>();
  const source = localizedEquipmentList(template.program_metadata?.equipment);
  if (source !== 'Нет данных') equipment.add(source);
  const restrictions: string[] = [];
  let unknown = !active;
  let missingEquipment = false;
  const owned = new Set<string>(active?.equipment_ids);
  for (const [i, day] of template.days.entries()) {
    for (const row of day.exercises) {
      const item = items.get(row.exercise_id);
      const movement = [day.title || `День ${i + 1}`, row.exercise_title || item?.title]
        .filter(Boolean)
        .join(' · ');
      if (item?.equipment === 'Турник' || item?.equipment === 'Брусья')
        equipment.add(item.equipment);
      if (avoided.some((avoid) => avoid.exercise_id === row.exercise_id))
        restrictions.push(`${movement} — упражнение исключено в профиле.`);
      if (!item || !active) {
        unknown = true;
        continue;
      }
      const status = equipmentAvailability(item, active);
      if (status === 'unknown') unknown = true;
      if (status === 'unavailable') {
        missingEquipment = true;
        const missing = item.required_equipment_ids?.filter((id) => !owned.has(id));
        restrictions.push(
          `${movement} — в профиле «${active.name}» нет инвентаря: ${localizedEquipmentList(missing)}.`,
        );
      }
    }
  }
  const differences: string[] = [];
  if (!template.days.length) differences.push('В программе нет тренировок.');
  if (profile?.goal && template.goal !== profile.goal)
    differences.push(`Цель программы — ${label('goal', template.goal)}.`);
  if (profile?.level && template.level !== profile.level)
    differences.push(`Уровень программы — ${label('level', template.level)}.`);
  const weekly = sessionsPerWeek(template);
  if (!weekly) differences.push('Частота в неделю не указана. Длина цикла её не определяет.');
  else if (profile?.workouts_per_week && weekly !== profile.workouts_per_week)
    differences.push(`Тренировок в неделю — ${weekly}, в профиле — ${profile.workouts_per_week}.`);
  return {
    blocked: restrictions.length > 0,
    differences,
    restrictions,
    missingEquipment,
    unknown,
    note: unknown
      ? 'Наличие инвентаря не проверено.'
      : missingEquipment
        ? 'Части инвентаря нет в выбранном профиле.'
        : 'Инвентарь совпадает с выбранным профилем.',
    equipment: [...equipment].join(', ') || 'Инвентарь не указан',
  };
}
