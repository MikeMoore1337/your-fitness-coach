import { useEffect, useId, useMemo, useState, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  ApiError,
  apiErrorDetailIncludes,
  authDiscardSnapshot,
  authDiscardChanged,
  authIdentityPending,
} from '../../shared/api/client';
import type {
  Exercise,
  ProgramTemplate,
  ProgramTemplateCreate,
  PublicExerciseDetail,
} from '../../shared/api/types';
import type { components } from '../../shared/api/schema';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { queryKeys } from '../../shared/queryKeys';
import { createIdempotencyKey } from '../coach/assignmentKey';
import { DisclosureIcon, Card, LoadingState } from '../../shared/ui/common';
import { orderExercisesForLevel } from './exerciseOrdering';
import { buildStrengthPreset, resolveStrengthRule, type StrengthSplit } from './strengthPresets';
import { usePersistentState } from '../../shared/storage';
import { programDraftStorageKey } from '../../shared/userScopedStorage';
import { useAuth } from '../../app/AuthProvider';
import { AppLink } from '../../shared/navigation/router';
import { dateInputValue, detectedTimeZone } from '../../shared/dateTime';
import { ContextualHelp } from '../../shared/ui/ContextualHelp';
import { applyRestSeconds } from './programRest';
import { ExerciseGuideDialog } from '../exercises/ExerciseGuideDialog';
import { scheduleWeekdaysForSave, templateDraftTitle } from './templateEditing';
import { ProgramDayEditor } from './ProgramDayEditor';
import { useRuntimeCapabilities } from '../../shared/runtime/runtime';
import { ProgramSettingsPanel } from './ProgramSettingsPanel';
import { ProgramPeriodization } from './ProgramPeriodization';
import { ActiveProgramPeriodization } from './ActiveProgramPeriodization';
import { templateWeekCycle } from './programPreviewFacts';
import './ProgramBuilderFocus.css';
import { DateInput } from '../../shared/ui/PickerInput';
import {
  productEventSurface,
  trackCoreProductEvent,
  trackGrowthEvent,
  trackProductEvent,
} from '../../shared/analytics/productEvents';
import {
  SIMPLE_PROGRAM_DEFAULTS,
  simpleTrainingTitle,
  trainingCountLabel,
} from './programDefaults';

type Day = ProgramTemplateCreate['days'][number];
type DraftExercise = Day['exercises'][number];
type WeeklyPrescription = NonNullable<DraftExercise['weekly_prescriptions']>[number];

function weekPrescription(exercise: DraftExercise, week: number): WeeklyPrescription {
  return (
    exercise.weekly_prescriptions?.find((item) => item.week_number === week) ?? {
      exercise_id: exercise.exercise_id,
      week_number: week,
      prescribed_sets: exercise.prescribed_sets ?? 1,
      prescribed_reps: exercise.prescribed_reps ?? '',
      prescribed_duration_minutes: exercise.prescribed_duration_minutes,
      rest_seconds: exercise.rest_seconds,
      prescription: exercise.prescription,
    }
  );
}

function projectSourceWeek(days: Day[], week: number): Day[] {
  return days.map((day) => ({
    ...day,
    exercises: day.exercises.map((exercise) => {
      if (week === 1 && !exercise.weekly_prescriptions?.some((item) => item.week_number === 1))
        return exercise;
      const weekly = weekPrescription(exercise, week);
      return {
        ...exercise,
        exercise_id: weekly.exercise_id,
        prescribed_sets: weekly.prescribed_sets,
        prescribed_reps: weekly.prescribed_reps,
        prescribed_duration_minutes: weekly.prescribed_duration_minutes,
        rest_seconds: weekly.rest_seconds,
        prescription: weekly.prescription ?? exercise.prescription,
      };
    }),
  }));
}
type ProgramTemplateAssignmentCreate = ProgramTemplateCreate & {
  start_date: string;
  duration_weeks: number;
  schedule_weekdays: number[] | null;
  replace_active: boolean;
};
const blankExercise = (
  restSeconds: number = SIMPLE_PROGRAM_DEFAULTS.restSeconds,
): Day['exercises'][number] => ({
  exercise_id: 0,
  prescribed_sets: 3,
  prescribed_reps: '8-12',
  prescribed_duration_minutes: null,
  rest_seconds: restSeconds,
  notes: '',
});
const blankDay = (index: number): Day => ({
  title: simpleTrainingTitle(index),
  exercises: [blankExercise()],
});
const weekdayLabels = [
  'Понедельник',
  'Вторник',
  'Среда',
  'Четверг',
  'Пятница',
  'Суббота',
  'Воскресенье',
];

function weekdayFromDate(value: string): number {
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.valueOf()) ? 0 : (date.getUTCDay() + 6) % 7;
}

function scheduleForDays(dayCount: number, startDate: string): number[] {
  const firstWeekday = weekdayFromDate(startDate);
  return Array.from({ length: dayCount }, (_, index) => (firstWeekday + index) % 7);
}

export function ProgramBuilder({
  targetTelegramId,
  targetClientId,
  targetName,
  editingTemplate,
  saveAsCopy = false,
  defaultOpen = false,
  publicExerciseSlug,
  onSaved,
  onDirtyChange,
}: {
  targetTelegramId?: number | null;
  targetClientId?: number | null;
  targetName?: string | null;
  editingTemplate?: ProgramTemplate | null;
  saveAsCopy?: boolean;
  defaultOpen?: boolean;
  publicExerciseSlug?: string | null;
  onSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const sectionId = useId();
  const { toast, confirm } = useFeedback();
  const { user, reloadUser } = useAuth();
  const replacingOwnProgram = !editingTemplate && !targetTelegramId && user?.has_active_program;
  const { canMutateProfile } = useRuntimeCapabilities();
  const queryClient = useQueryClient();
  const draftScope = editingTemplate
    ? `template_${saveAsCopy ? 'copy_' : ''}${editingTemplate.id}`
    : targetTelegramId
      ? `client_${targetTelegramId}`
      : `user_${user?.id ?? 'me'}`;
  const [title, setTitle, clearTitleDraft] = usePersistentState(
    programDraftStorageKey('title', draftScope),
    editingTemplate
      ? templateDraftTitle(editingTemplate, saveAsCopy)
      : SIMPLE_PROGRAM_DEFAULTS.title,
  );
  const [goal, setGoal, clearGoalDraft] = usePersistentState<ProgramTemplateCreate['goal']>(
    programDraftStorageKey('goal', draftScope),
    (editingTemplate?.goal as ProgramTemplateCreate['goal'] | undefined) ??
      SIMPLE_PROGRAM_DEFAULTS.goal,
  );
  const [level, setLevel, clearLevelDraft] = usePersistentState<ProgramTemplateCreate['level']>(
    programDraftStorageKey('level', draftScope),
    (editingTemplate?.level as ProgramTemplateCreate['level'] | undefined) ??
      SIMPLE_PROGRAM_DEFAULTS.level,
  );
  const [days, setDays, clearDaysDraft] = usePersistentState<Day[]>(
    programDraftStorageKey('days', draftScope),
    editingTemplate?.days.map((day) => ({
      title: day.title,
      exercises: day.exercises.map((exercise) => ({
        exercise_id: exercise.exercise_id,
        prescribed_sets: exercise.prescribed_sets,
        prescribed_reps: exercise.prescribed_reps,
        prescribed_duration_minutes: exercise.prescribed_duration_minutes,
        rest_seconds: exercise.rest_seconds,
        notes: exercise.notes,
        superset_group: exercise.superset_group,
        superset_order: exercise.superset_order,
        prescription: exercise.prescription,
        group_id: exercise.group_id,
        group_kind: exercise.group_kind,
        group_order: exercise.group_order,
        weekly_prescriptions: exercise.weekly_prescriptions,
      })),
    })) ?? [blankDay(1)],
  );
  const [defaultRestSeconds, setDefaultRestSeconds, clearDefaultRestDraft] =
    usePersistentState<number>(
      programDraftStorageKey('rest', draftScope),
      SIMPLE_PROGRAM_DEFAULTS.restSeconds,
    );
  const defaultStartDate = dateInputValue(
    new Date(),
    user?.profile?.timezone || detectedTimeZone(),
  );
  const [startDate, setStartDate, clearStartDateDraft] = usePersistentState(
    programDraftStorageKey('start', draftScope),
    editingTemplate?.assigned_program_start_date ?? defaultStartDate,
  );
  const [durationWeeks, setDurationWeeks, clearDurationDraft] = usePersistentState<number>(
    programDraftStorageKey('duration', draftScope),
    (editingTemplate?.is_active_for_current_user && !saveAsCopy
      ? editingTemplate.assigned_program_duration_weeks
      : null) ??
      (templateWeekCycle(editingTemplate) ? editingTemplate?.default_duration_weeks : undefined) ??
      SIMPLE_PROGRAM_DEFAULTS.durationWeeks,
  );
  const [weekCycle, setWeekCycle, clearWeekCycleDraft] = usePersistentState<NonNullable<
    ProgramTemplateCreate['week_cycle']
  > | null>(programDraftStorageKey('week-cycle', draftScope), templateWeekCycle(editingTemplate));
  const [sourceWeek, setSourceWeek] = useState<number | ''>(1);
  const sourceWeekValid =
    typeof sourceWeek === 'number' &&
    Number.isInteger(sourceWeek) &&
    sourceWeek >= 1 &&
    (!weekCycle || sourceWeek <= weekCycle.length_weeks);
  const selectedSourceWeek = sourceWeekValid ? (sourceWeek as number) : 1;
  const [scheduleWeekdays, setScheduleWeekdays, clearScheduleDraft] = usePersistentState<number[]>(
    programDraftStorageKey('weekdays', draftScope),
    editingTemplate?.assigned_program_schedule_weekdays ?? [],
  );
  const activeProgramEdit = Boolean(
    editingTemplate &&
    !saveAsCopy &&
    editingTemplate.is_active_for_current_user &&
    editingTemplate.assigned_program_id != null &&
    editingTemplate.current_revision_number != null,
  );
  const [split, setSplit] = useState<StrengthSplit>('upper_lower');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [session] = useState(() =>
    targetTelegramId ? { ...authDiscardSnapshot(), userId: user?.id } : null,
  );
  const isCurrent = () => !session || (!authDiscardChanged(session) && !authIdentityPending());
  const attempt = useRef<{ scope: string; key: string } | null>(null);
  const checkRecipient = useMutation({
    networkMode: 'always',
    mutationFn: async (draft: { exerciseIds: number[]; snapshot: string }) => {
      if (!targetClientId || !isCurrent()) throw new Error('Получатель недоступен');
      const rows = await api<components['schemas']['BulkRecipient'][]>(
        '/api/v1/coach/bulk/preview',
        {
          method: 'POST',
          body: {
            action: 'program',
            client_ids: [targetClientId],
            groups: {},
            draft_exercise_ids: draft.exerciseIds.length ? draft.exerciseIds : undefined,
          },
        },
      );
      return rows.find((row) => row.client_id === targetClientId);
    },
    onSuccess: (row) => {
      if (!isCurrent()) return;
      if (row?.eligible && row.link_id) setReviewOpen(true);
      else {
        toast(
          row?.reason === 'Назначение недоступно'
            ? 'Назначение недоступно. Проверьте упражнения в программе.'
            : (row?.reason || 'Нет действующей связи') + '. Новое назначение недоступно.',
          'error',
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients });
      }
    },
    onError: () => {
      if (isCurrent()) toast('Не удалось проверить получателя. Обновите список клиентов.', 'error');
    },
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const snapshot = JSON.stringify([
    title,
    goal,
    level,
    days,
    defaultRestSeconds,
    startDate,
    durationWeeks,
    weekCycle,
    scheduleWeekdays,
  ]);
  const [originalSnapshot] = useState(snapshot);
  if (targetTelegramId && reviewOpen && checkRecipient.variables?.snapshot !== snapshot)
    setReviewOpen(false);
  useEffect(() => {
    onDirtyChange?.(snapshot !== originalSnapshot);
  }, [onDirtyChange, originalSnapshot, snapshot]);
  const [guide, setGuide] = useState<{ id: number; title: string } | null>(null);
  const [creationSuccess, setCreationSuccess] = useState<{ canStartToday: boolean } | null>(null);
  const exercises = useQuery({
    queryKey: ['exercises'],
    queryFn: () => api<Exercise[]>('/api/v1/programs/exercises'),
  });
  const publicExerciseDetails = useQuery({
    queryKey: ['public', 'exercises', publicExerciseSlug],
    queryFn: () =>
      api<PublicExerciseDetail>(
        `/api/v1/public/exercises/${encodeURIComponent(publicExerciseSlug ?? '')}`,
      ),
    enabled: Boolean(publicExerciseSlug && !editingTemplate && !targetTelegramId),
    retry: false,
  });
  const publishedExerciseSlug = publicExerciseDetails.data?.slug;
  const publicExercise = publishedExerciseSlug
    ? exercises.data?.find(
        (exercise) => (exercise.canonical_slug ?? exercise.slug) === publishedExerciseSlug,
      )
    : undefined;
  const [publicExerciseAdded, setPublicExerciseAdded] = useState<number | null>(null);
  const addPublicExercise = (exercise: Exercise) => {
    const first = days[0];
    if (!first || first.exercises.some((item) => item.exercise_id === exercise.id)) return;
    const row = { ...blankExercise(defaultRestSeconds), exercise_id: exercise.id };
    const vacant = first.exercises.findIndex((item) => item.exercise_id === 0);
    const exercisesForDay =
      vacant < 0
        ? [...first.exercises, row]
        : first.exercises.map((item, index) => (index === vacant ? row : item));
    setDays([{ ...first, exercises: exercisesForDay }, ...days.slice(1)]);
    setPublicExerciseAdded(exercise.id);
  };
  const catalog = useMemo(() => {
    const all = exercises.data ?? [];
    if (!targetTelegramId) return all;
    // The coach catalog also contains private exercises from other clients.
    // A personal override and its base exercise share the same effective id.
    const visible = new Map(
      all.filter((row) => row.created_by_user_id == null).map((row) => [row.id, row]),
    );
    for (const row of all)
      if (targetClientId && row.created_by_user_id === targetClientId) visible.set(row.id, row);
    return [...visible.values()];
  }, [exercises.data, targetClientId, targetTelegramId]);
  const orderedExercises = useMemo(() => orderExercisesForLevel(catalog, level), [catalog, level]);

  const effectiveScheduleWeekdays =
    scheduleWeekdays.length === days.length
      ? scheduleWeekdays
      : scheduleForDays(days.length, startDate);
  const scheduleOffsets = effectiveScheduleWeekdays.map(
    (weekday) => (weekday - (effectiveScheduleWeekdays[0] ?? weekday) + 7) % 7,
  );
  const usesSequentialCycle = days.length > 7;
  const scheduleIsValid =
    usesSequentialCycle ||
    (effectiveScheduleWeekdays.length === days.length &&
      new Set(effectiveScheduleWeekdays).size === effectiveScheduleWeekdays.length &&
      scheduleOffsets.every(
        (offset, index) => index === 0 || offset > scheduleOffsets[index - 1]!,
      ));
  const updateTemplatePath =
    editingTemplate && !saveAsCopy ? `/api/v1/programs/templates/${editingTemplate.id}` : null;

  const createPayload = (
    replaceActive: boolean,
    linkId?: number,
  ): ProgramTemplateAssignmentCreate => ({
    title,
    goal,
    level,
    ...(linkId ? { link_id: linkId } : {}),
    mode: targetTelegramId ? 'coach' : 'self',
    target_telegram_user_id: targetTelegramId || null,
    target_full_name: targetName || null,
    assign_after_create: !editingTemplate,
    start_date: startDate,
    duration_weeks: durationWeeks,
    week_cycle: weekCycle,
    schedule_weekdays: scheduleWeekdaysForSave(days.length, effectiveScheduleWeekdays),
    expected_revision_number: activeProgramEdit
      ? editingTemplate?.current_revision_number
      : undefined,
    replace_active: replaceActive,
    days: days.map((day) => ({
      ...day,
      exercises: day.exercises
        .filter((item) => item.exercise_id > 0)
        .map((item) => ({
          ...item,
          weekly_prescriptions:
            weekCycle &&
            days.some((draftDay) =>
              draftDay.exercises.some((row) => (row.weekly_prescriptions?.length ?? 0) > 0),
            )
              ? Array.from({ length: weekCycle.length_weeks }, (_, index) =>
                  weekPrescription(item, index + 1),
                )
              : item.weekly_prescriptions,
        })),
    })),
  });
  const mutation = useMutation({
    networkMode: targetTelegramId ? 'always' : 'online',
    retry: (count, error) =>
      Boolean(
        targetTelegramId &&
        count < 1 &&
        isCurrent() &&
        (error instanceof SyntaxError ||
          (error instanceof ApiError && (error.status === 0 || error.status >= 500))),
      ),
    mutationFn: async ({
      replaceActive,
      recipient,
    }: {
      replaceActive: boolean;
      recipient?: { key: string; body: ProgramTemplateAssignmentCreate };
    }) => {
      if (targetTelegramId && (!recipient || !isCurrent()))
        throw new DOMException('Сессия изменилась', 'AbortError');
      const response = await api<
        ProgramTemplate | components['schemas']['ProgramTemplateCreateResponse']
      >(updateTemplatePath ?? '/api/v1/programs/templates', {
        method: updateTemplatePath ? 'PATCH' : 'POST',
        headers: recipient ? { 'Idempotency-Key': recipient.key } : undefined,
        body: recipient?.body ?? createPayload(replaceActive),
      });
      if (recipient && (!response || !('template' in response) || !response.assigned_program_id))
        throw new SyntaxError('Нет подтверждения назначения');
      return response;
    },
    onSuccess: async (response) => {
      if (!isCurrent()) return;
      attempt.current = null;
      const result = response && 'template' in response ? response.template : response;
      setReviewOpen(false);
      if (
        publicExerciseAdded !== null &&
        result?.days?.some((day) =>
          day.exercises.some((exercise) => exercise.exercise_id === publicExerciseAdded),
        )
      ) {
        trackGrowthEvent('exercise_added_from_public_page');
        setPublicExerciseAdded(null);
      }
      if (!editingTemplate) {
        trackGrowthEvent('program_added');
        if (targetTelegramId) {
          trackProductEvent({
            name: 'trainer_program_assigned',
            surface: productEventSurface(),
          });
        } else {
          trackCoreProductEvent(
            { name: 'program_activated', surface: productEventSurface() },
            'program_activated',
          );
        }
      }
      toast(
        result?.assigned_program_updated
          ? 'Программа сохранена. Будущие тренировки обновлены'
          : saveAsCopy
            ? 'Личная копия программы создана'
            : editingTemplate
              ? 'Изменения программы сохранены'
              : targetTelegramId
                ? 'Программа создана и назначена'
                : 'Программа создана',
      );
      if (!editingTemplate && !targetTelegramId) {
        setCreationSuccess({
          canStartToday:
            startDate === defaultStartDate &&
            effectiveScheduleWeekdays[0] === weekdayFromDate(defaultStartDate),
        });
      }
      clearTitleDraft(
        editingTemplate
          ? templateDraftTitle(editingTemplate, saveAsCopy)
          : SIMPLE_PROGRAM_DEFAULTS.title,
      );
      clearGoalDraft(
        (editingTemplate?.goal as ProgramTemplateCreate['goal'] | undefined) ??
          SIMPLE_PROGRAM_DEFAULTS.goal,
      );
      clearLevelDraft(
        (editingTemplate?.level as ProgramTemplateCreate['level'] | undefined) ??
          SIMPLE_PROGRAM_DEFAULTS.level,
      );
      clearDaysDraft([blankDay(1)]);
      clearDefaultRestDraft(SIMPLE_PROGRAM_DEFAULTS.restSeconds);
      clearStartDateDraft(result?.assigned_program_start_date ?? defaultStartDate);
      clearDurationDraft(
        result?.assigned_program_duration_weeks ?? SIMPLE_PROGRAM_DEFAULTS.durationWeeks,
      );
      clearWeekCycleDraft(templateWeekCycle(editingTemplate));
      clearScheduleDraft(result?.assigned_program_schedule_weekdays ?? []);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['templates'] }),
        queryClient.invalidateQueries({ queryKey: ['workout'] }),
        queryClient.invalidateQueries({ queryKey: ['assigned-program'] }),
        queryClient.invalidateQueries({ queryKey: ['coach', 'programs'] }),
        queryClient.invalidateQueries({ queryKey: ['coach', 'clients'] }),
        queryClient.invalidateQueries({ queryKey: ['coach', 'client-summaries'] }),
        reloadUser(),
      ]);
      onSaved?.();
    },
    onError: async (reason, variables) => {
      if (!isCurrent()) return;
      if (
        targetTelegramId &&
        reason instanceof ApiError &&
        [403, 404, 409].includes(reason.status)
      ) {
        setReviewOpen(false);
        toast(
          'Назначение недоступно. Проверьте связь с клиентом и его текущую программу.',
          'error',
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients }),
          queryClient.invalidateQueries({ queryKey: ['coach', 'programs'] }),
        ]);
        return;
      }
      if (
        reason instanceof ApiError &&
        reason.status === 409 &&
        !variables.replaceActive &&
        apiErrorDetailIncludes(reason, 'confirmation')
      ) {
        if (
          await confirm({
            title: 'Заменить активную программу?',
            message:
              'Текущая программа будет отправлена в архив. Тренировку, которая уже идёт, заменить нельзя.',
            confirmText: 'Заменить программу',
          })
        )
          mutation.mutate({ replaceActive: true });
        return;
      }
      toast(
        reason instanceof ApiError && reason.status === 409
          ? 'Программа уже изменилась на другом устройстве. Обновите список и повторите сохранение.'
          : apiErrorDetailIncludes(reason, 'in progress')
            ? 'Сначала завершите текущую тренировку — во время неё программу заменить нельзя.'
            : (reason as Error).message,
        'error',
      );
    },
  });

  const totalExercises = days.reduce(
    (count, day) => count + day.exercises.filter((item) => item.exercise_id > 0).length,
    0,
  );
  const hasDetailedPrescriptions = days.some((day) =>
    day.exercises.some((item) => item.prescription || (item.weekly_prescriptions?.length ?? 0) > 0),
  );
  const sourceSetCount = days.reduce(
    (sum, day) =>
      sum +
      day.exercises
        .filter((item) => item.exercise_id > 0)
        .reduce(
          (count, item) =>
            count +
            Math.max(
              item.prescription?.segments.length ?? item.prescribed_sets ?? 1,
              ...(item.weekly_prescriptions ?? []).map(
                (weekly) => weekly.prescription?.segments.length ?? weekly.prescribed_sets,
              ),
            ),
          0,
        ),
    0,
  );
  const sourceBudgetExceeded = Boolean(
    weekCycle && weekCycle.length_weeks * sourceSetCount > 20000,
  );
  const hasExtraWeeks = Boolean(
    weekCycle &&
    days.some((day) =>
      day.exercises.some((item) =>
        item.weekly_prescriptions?.some((weekly) => weekly.week_number > weekCycle.length_weeks),
      ),
    ),
  );
  const reviewIssues: string[] = [];
  if (!title.trim()) reviewIssues.push('Укажите название программы.');
  if (
    !Number.isSafeInteger(durationWeeks) ||
    durationWeeks < 1 ||
    (!weekCycle && durationWeeks > 24)
  )
    reviewIssues.push(
      weekCycle ? 'Укажите длительность программы.' : 'Укажите длительность от 1 до 24 недель.',
    );
  if (
    weekCycle &&
    (!Number.isInteger(weekCycle.length_weeks) ||
      weekCycle.length_weeks < 1 ||
      weekCycle.length_weeks > 20000)
  )
    reviewIssues.push('Укажите допустимое количество исходных недель.');
  if (weekCycle && !weekCycle.repeat && durationWeeks > weekCycle.length_weeks)
    reviewIssues.push('Без повтора срок не может быть больше исходного цикла.');
  if (weekCycle && hasExtraWeeks)
    reviewIssues.push('Подтвердите удаление предписаний за пределами исходного цикла.');
  if (weekCycle && !sourceWeekValid) reviewIssues.push('Укажите существующую исходную неделю.');
  if (sourceBudgetExceeded) reviewIssues.push('Размер недельной схемы превышает допустимый объём.');
  if (!scheduleIsValid) reviewIssues.push('Проверьте расписание тренировок.');
  days.forEach((day, index) => {
    if (!day.title.trim()) reviewIssues.push('День ' + (index + 1) + ': укажите название.');
    if (!day.exercises.some((item) => item.exercise_id > 0))
      reviewIssues.push('День ' + (index + 1) + ': добавьте хотя бы одно упражнение.');
    day.exercises
      .filter((item) => item.exercise_id > 0)
      .forEach((item) => {
        const cardio =
          catalog.find((exercise) => exercise.id === item.exercise_id)?.metric_type === 'cardio';
        if (
          cardio &&
          (!item.prescribed_duration_minutes ||
            item.prescribed_duration_minutes < 1 ||
            item.prescribed_duration_minutes > 600)
        )
          reviewIssues.push('День ' + (index + 1) + ': проверьте длительность.');
        if (
          !cardio &&
          (!item.prescribed_sets ||
            item.prescribed_sets < 1 ||
            item.prescribed_sets > 10 ||
            !item.prescribed_reps?.trim() ||
            item.rest_seconds == null ||
            item.rest_seconds < 15 ||
            item.rest_seconds > 600)
        )
          reviewIssues.push('День ' + (index + 1) + ': проверьте подходы, повторы и отдых.');
      });
  });
  const openReview = () => {
    if (checkRecipient.isPending || mutation.isPending) return;
    if (!targetTelegramId) {
      setReviewOpen(true);
      return;
    }
    setReviewOpen(false);
    const exerciseIds = [
      ...new Set(
        createPayload(false).days.flatMap((day) =>
          day.exercises.flatMap((item) => [
            item.exercise_id,
            ...(item.weekly_prescriptions ?? []).map((week) => week.exercise_id),
          ]),
        ),
      ),
    ];
    checkRecipient.mutate({ exerciseIds, snapshot });
  };
  const submitReviewedProgram = async () => {
    if (
      !reviewOpen ||
      checkRecipient.isPending ||
      mutation.isPending ||
      reviewIssues.length ||
      navigator.onLine === false
    )
      return;
    let replaceActive = false;
    if (replacingOwnProgram) {
      if (
        !(await confirm({
          title: 'Заменить активную программу?',
          message:
            'Текущая программа будет архивирована. Тренировку, которая уже идёт, заменить нельзя.',
          confirmText: 'Создать и заменить',
        }))
      )
        return;
      replaceActive = true;
    }
    if (targetTelegramId) {
      const linkId = checkRecipient.data?.link_id;
      if (!linkId || !isCurrent()) return;
      const body = createPayload(false, linkId);
      const scope = JSON.stringify(body);
      if (attempt.current?.scope !== scope)
        attempt.current = { scope, key: createIdempotencyKey() };
      mutation.mutate({ replaceActive: false, recipient: { key: attempt.current.key, body } });
    } else mutation.mutate({ replaceActive });
  };
  const updateDay = (index: number, next: Day | ((current: Day) => Day)) =>
    setDays((currentDays) =>
      currentDays.map((day, dayIndex) => {
        if (dayIndex !== index) return day;
        const currentWeekDay = projectSourceWeek([day], selectedSourceWeek)[0]!;
        const edited = typeof next === 'function' ? next(currentWeekDay) : next;
        if (!weekCycle || selectedSourceWeek === 1) return edited;
        return {
          ...day,
          exercises: day.exercises.map((exercise, exerciseIndex) => {
            const replacement = edited.exercises[exerciseIndex]!;
            const weekly = Array.from({ length: weekCycle.length_weeks }, (_, weekIndex) =>
              weekPrescription(exercise, weekIndex + 1),
            );
            weekly[selectedSourceWeek - 1] = {
              ...weekly[selectedSourceWeek - 1]!,
              exercise_id: replacement.exercise_id,
              prescribed_sets: replacement.prescribed_sets ?? 1,
              prescribed_reps: replacement.prescribed_reps ?? '',
              prescribed_duration_minutes: replacement.prescribed_duration_minutes,
              rest_seconds: replacement.rest_seconds,
              prescription: replacement.prescription,
            };
            return { ...exercise, weekly_prescriptions: weekly };
          }),
        };
      }),
    );
  const rule = resolveStrengthRule(level, split);
  const [presetDays, setPresetDays] = useState<number>(rule.recommended);
  const loadPreset = async () => {
    const hasManualWork = days.some(
      (day) =>
        day.exercises.some((exercise) => exercise.exercise_id > 0) ||
        day.title.trim() !== simpleTrainingTitle(days.indexOf(day) + 1),
    );
    if (
      hasManualWork &&
      !(await confirm({
        title: 'Заменить текущий черновик?',
        message: 'Дни и упражнения из текущего черновика будут заменены силовым шаблоном.',
        confirmText: 'Заменить',
      }))
    )
      return;
    const nextRule = resolveStrengthRule(level, split);
    const normalizedDays = Math.min(nextRule.max, Math.max(nextRule.min, presetDays));
    setPresetDays(normalizedDays);
    setDays(
      applyRestSeconds(
        buildStrengthPreset(catalog, level, split, normalizedDays),
        defaultRestSeconds,
      ),
    );
    setTitle(
      `${{ fullbody: 'Всё тело', upper_lower: 'Верх/низ', push_pull_legs: 'Толкай/тяни/ноги (PPL)', split: 'Сплит' }[split]} · ${normalizedDays} дн.`,
    );
    if (nextRule.warning) toast(nextRule.warning, 'error');
    else toast('Силовой шаблон загружен');
  };

  useEffect(() => {
    if (!defaultOpen || editingTemplate || targetTelegramId) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById('program-builder');
      if (!target) return;
      if (target instanceof HTMLDetailsElement) target.open = true;
      target.scrollIntoView({ block: 'start' });
      target.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [defaultOpen, editingTemplate, targetTelegramId]);

  return (
    <Card
      className={`program-builder${settingsOpen ? ' program-builder--settings-open' : ''}`}
      collapsible={false}
      id={!editingTemplate && !targetTelegramId ? 'program-builder' : undefined}
      title={
        editingTemplate
          ? saveAsCopy
            ? 'Редактирование личной копии'
            : 'Редактирование программы'
          : targetTelegramId
            ? `Новая программа для ${targetName || targetTelegramId}`
            : 'Создать свою программу'
      }
      description={
        editingTemplate
          ? undefined
          : targetTelegramId
            ? `Назначение для ${targetName || targetTelegramId}`
            : undefined
      }
    >
      {exercises.isLoading ? (
        <LoadingState />
      ) : creationSuccess ? (
        <section className="program-builder-success" role="status">
          <span className="eyebrow">Программа готова</span>
          <h3>
            {creationSuccess.canStartToday
              ? 'Можно переходить к тренировке'
              : 'Программа сохранена и назначена'}
          </h3>
          <p>
            {creationSuccess.canStartToday
              ? 'Первая тренировка уже запланирована на сегодня. Она начнётся только после вашего действия.'
              : 'Откройте «Сегодня» в дату первой тренировки, чтобы начать её.'}
          </p>
          <div className="program-builder-success__actions app-action-group">
            <AppLink className="button-link" to="/app?section=today">
              {creationSuccess.canStartToday ? 'Перейти к тренировке' : 'Открыть «Сегодня»'}
            </AppLink>
            <button type="button" className="secondary" onClick={() => setCreationSuccess(null)}>
              Создать ещё одну
            </button>
          </div>
        </section>
      ) : (
        <form
          className={
            editingTemplate ? 'stack top-gap program-builder--personal-editor' : 'stack top-gap'
          }
          onSubmit={(event) => {
            event.preventDefault();
            if (!settingsOpen) openReview();
          }}
        >
          <div className="program-builder-primary stack" hidden={settingsOpen}>
            {publicExercise && (
              <button
                type="button"
                className="secondary"
                disabled={days[0]?.exercises.some((item) => item.exercise_id === publicExercise.id)}
                onClick={() => addPublicExercise(publicExercise)}
              >
                Добавить «{publicExercise.title}» в первый день
              </button>
            )}
            {saveAsCopy && (
              <p className="program-builder-copy-note">
                Исходный шаблон не изменится. Изменения сохранятся в отдельной личной копии.
              </p>
            )}
            <section
              className="program-builder-basics stack"
              aria-labelledby={`${sectionId}-program-basics-title`}
            >
              <div>
                <span className="eyebrow">Шаг 1</span>
                <h3 id={`${sectionId}-program-basics-title`}>Основа программы</h3>
              </div>
              <div className="form-grid">
                <label className="field">
                  <span>Название</span>
                  <input
                    value={title}
                    maxLength={128}
                    enterKeyHint="next"
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </label>
              </div>
            </section>
            <div className="program-builder-days-heading">
              <div>
                <span className="eyebrow">Шаг 2</span>
                <h3>Тренировочные дни</h3>
              </div>
            </div>
            {weekCycle && !activeProgramEdit && weekCycle.length_weeks > 1 && (
              <div className="program-builder-section stack">
                <label className="field">
                  <span>Исходная неделя</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={weekCycle.length_weeks}
                    value={sourceWeek}
                    onChange={(event) =>
                      setSourceWeek(event.target.value === '' ? '' : Number(event.target.value))
                    }
                    disabled={sourceBudgetExceeded}
                    required
                  />
                </label>
                <p className="muted">
                  Предписания относятся к выбранной исходной неделе. Состав дней меняется в первой
                  неделе.
                </p>
              </div>
            )}
            <ProgramDayEditor
              days={projectSourceWeek(
                days,
                weekCycle && !activeProgramEdit ? selectedSourceWeek : 1,
              )}
              setDays={setDays}
              updateDay={updateDay}
              exercises={orderedExercises}
              equipmentFilterEnabled={!targetTelegramId && canMutateProfile}
              defaultRestSeconds={defaultRestSeconds}
              onOpenGuide={(exercise) => setGuide({ id: exercise.id, title: exercise.title })}
              sourceWeek={weekCycle && !activeProgramEdit ? selectedSourceWeek : 1}
            />
          </div>
          <ProgramSettingsPanel
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            valid={
              scheduleIsValid &&
              Number.isInteger(durationWeeks) &&
              durationWeeks >= 1 &&
              (weekCycle !== null || durationWeeks <= 24) &&
              !hasExtraWeeks &&
              !sourceBudgetExceeded &&
              (!weekCycle ||
                (Number.isInteger(weekCycle.length_weeks) &&
                  weekCycle.length_weeks >= 1 &&
                  weekCycle.length_weeks <= 20000 &&
                  (weekCycle.repeat || durationWeeks <= weekCycle.length_weeks))) &&
              Boolean(startDate) &&
              defaultRestSeconds >= 15 &&
              defaultRestSeconds <= 600
            }
          >
            <section
              className="program-builder-section stack"
              aria-labelledby={`${sectionId}-program-profile-title`}
            >
              <h3 id={`${sectionId}-program-profile-title`}>Цель и уровень</h3>
              <p className="muted">Для чего и какой уровень подготовки</p>
              <div className="form-grid">
                <label className="field">
                  <span>Цель</span>
                  <select
                    value={goal}
                    onChange={(event) =>
                      setGoal(event.target.value as ProgramTemplateCreate['goal'])
                    }
                  >
                    <option value="fat_loss">Похудение</option>
                    <option value="muscle_gain">Набор</option>
                    <option value="maintenance">Поддержание</option>
                    <option value="recomposition">Рекомпозиция</option>
                  </select>
                </label>
                <label className="field">
                  <span>Уровень</span>
                  <select
                    value={level}
                    onChange={(event) =>
                      setLevel(event.target.value as ProgramTemplateCreate['level'])
                    }
                  >
                    <option value="beginner">Начальный</option>
                    <option value="intermediate">Средний</option>
                    <option value="advanced">Продвинутый</option>
                  </select>
                </label>
              </div>
            </section>
            <section
              className="program-builder-section stack"
              aria-labelledby={`${sectionId}-program-schedule-title`}
            >
              <h3 id={`${sectionId}-program-schedule-title`}>Расписание</h3>
              <p className="muted">
                {activeProgramEdit
                  ? 'Дата начала и длительность текущего цикла сохраняются. Здесь можно обновить дни будущих тренировок.'
                  : 'Когда начинать и как часто тренироваться.'}
              </p>
              <div className="form-grid">
                <label className="field">
                  <span>Начать не раньше</span>
                  <DateInput
                    disabled={activeProgramEdit}
                    min={defaultStartDate}
                    value={startDate}
                    onChange={(event) => {
                      setStartDate(event.target.value);
                      setScheduleWeekdays(scheduleForDays(days.length, event.target.value));
                    }}
                    required
                  />
                </label>
                <label className="field">
                  <span>Длительность, недель</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    disabled={activeProgramEdit}
                    min="1"
                    max={weekCycle ? undefined : 24}
                    value={durationWeeks}
                    onChange={(event) => setDurationWeeks(Number(event.target.value))}
                    required
                  />
                </label>
              </div>
              {usesSequentialCycle ? (
                <ContextualHelp summary="Как устроен цикл?">
                  <p>
                    Восьмидневный цикл планируется последовательно и автоматически повторяется после
                    восьмой тренировки.
                  </p>
                </ContextualHelp>
              ) : (
                <div className="form-grid">
                  {days.map((day, dayIndex) => (
                    <label className="field" key={`schedule-${dayIndex}`}>
                      <span>{day.title || simpleTrainingTitle(dayIndex + 1)}</span>
                      <select
                        value={effectiveScheduleWeekdays[dayIndex] ?? ''}
                        onChange={(event) =>
                          setScheduleWeekdays(
                            effectiveScheduleWeekdays.map((value, index) =>
                              index === dayIndex ? Number(event.target.value) : value,
                            ),
                          )
                        }
                      >
                        {weekdayLabels.map((label, weekday) => (
                          <option value={weekday} key={label}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              {!scheduleIsValid && (
                <p className="field-error" role="alert">
                  Выберите разные дни недели в порядке тренировок. После воскресенья можно
                  продолжить с понедельника.
                </p>
              )}
            </section>
            {activeProgramEdit &&
            editingTemplate?.assigned_program_id != null &&
            editingTemplate.current_revision_number != null ? (
              settingsOpen ? (
                <ActiveProgramPeriodization
                  programId={editingTemplate.assigned_program_id}
                  revision={editingTemplate.current_revision_number}
                  duration={durationWeeks}
                  initialWeek={Math.min(
                    durationWeeks,
                    Math.max(
                      1,
                      Math.floor(
                        (Date.parse(`${defaultStartDate}T00:00:00Z`) -
                          Date.parse(`${startDate}T00:00:00Z`)) /
                          604800000,
                      ) + 1,
                    ),
                  )}
                  exercises={orderedExercises}
                  dirty={snapshot !== originalSnapshot}
                  readOnly={
                    editingTemplate.assigned_by_user_id != null &&
                    editingTemplate.assigned_by_user_id !== user?.id
                  }
                  onChanged={() => {
                    void Promise.all([
                      queryClient.invalidateQueries({ queryKey: ['templates'] }),
                      queryClient.invalidateQueries({ queryKey: ['workout'] }),
                      queryClient.invalidateQueries({ queryKey: ['assigned-program'] }),
                      queryClient.invalidateQueries({ queryKey: ['coach', 'programs'] }),
                      queryClient.invalidateQueries({ queryKey: ['coach', 'clients'] }),
                      queryClient.invalidateQueries({ queryKey: ['coach', 'client-summaries'] }),
                    ]).then(() => onSaved?.());
                  }}
                />
              ) : null
            ) : (
              <ProgramPeriodization
                cycle={weekCycle}
                onChange={(value) => {
                  setWeekCycle(value);
                  if (value && value.length_weeks >= 1)
                    setSourceWeek((current) =>
                      value.length_weeks * sourceSetCount > 20000
                        ? 1
                        : typeof current === 'number'
                          ? Math.min(current, value.length_weeks)
                          : 1,
                    );
                }}
                duration={durationWeeks}
                onDurationChange={setDurationWeeks}
                days={days}
                disabled={false}
              />
            )}
            {weekCycle && hasExtraWeeks && (
              <div className="field-error" role="alert">
                <p>
                  В сокращаемых неделях сохранены предписания. Их нужно удалить, прежде чем
                  сохранить новую длину цикла.
                </p>
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Удалить предписания лишних недель?',
                        message: 'Останутся предписания только для недель выбранной длины цикла.',
                        confirmText: 'Удалить предписания',
                      })
                    ) {
                      setDays((current) =>
                        current.map((day) => ({
                          ...day,
                          exercises: day.exercises.map((exercise) => ({
                            ...exercise,
                            weekly_prescriptions: exercise.weekly_prescriptions?.filter(
                              (item) => item.week_number <= weekCycle.length_weeks,
                            ),
                          })),
                        })),
                      );
                    }
                  }}
                >
                  Подтвердить сокращение
                </button>
              </div>
            )}
            <details className="program-builder-optional">
              <summary className="yfc-disclosure-summary">
                <span>
                  <strong>Дополнительно</strong>
                  <small>Быстрое заполнение и общий отдых</small>
                </span>
                <DisclosureIcon />
              </summary>
              <div className="program-builder-optional__body stack">
                <section
                  className="program-builder-section stack"
                  aria-labelledby={`${sectionId}-strength-template-title`}
                >
                  <h3 id={`${sectionId}-strength-template-title`}>Быстрое заполнение</h3>
                  <div className="form-grid">
                    <label className="field">
                      <span>Схема</span>
                      <select
                        value={split}
                        onChange={(event) => {
                          const next = event.target.value as StrengthSplit;
                          setSplit(next);
                          setPresetDays(resolveStrengthRule(level, next).recommended);
                        }}
                      >
                        <option value="fullbody">Всё тело</option>
                        <option value="upper_lower">Верх/Низ</option>
                        <option value="push_pull_legs">Тяни/Толкай/Ноги</option>
                        <option value="split">Сплит</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>
                        Тренировок ({rule.min}–{rule.max})
                      </span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={rule.min}
                        max={rule.max}
                        value={presetDays}
                        onChange={(event) => setPresetDays(Number(event.target.value))}
                      />
                    </label>
                  </div>
                  {rule.warning && <p className="muted">{rule.warning}</p>}
                  <button type="button" className="secondary" onClick={() => void loadPreset()}>
                    Заполнить по шаблону
                  </button>
                </section>
                <section
                  className="program-builder-section stack"
                  aria-labelledby={`${sectionId}-program-rest-title`}
                >
                  <h3 id={`${sectionId}-program-rest-title`}>Отдых между подходами</h3>
                  <p className="muted">
                    Общий отдых можно применить ко всем упражнениям, а затем изменить точечно.
                  </p>
                  <div className="toolbar wrap program-builder-rest-actions">
                    <label className="field">
                      <span>Общий отдых, сек</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="15"
                        max="600"
                        value={defaultRestSeconds}
                        onChange={(event) => setDefaultRestSeconds(Number(event.target.value))}
                        required
                      />
                    </label>
                    <button
                      type="button"
                      className="secondary"
                      disabled={
                        defaultRestSeconds < 15 ||
                        defaultRestSeconds > 600 ||
                        hasDetailedPrescriptions
                      }
                      onClick={() => {
                        setDays(applyRestSeconds(days, defaultRestSeconds));
                        toast('Общее время отдыха применено ко всем упражнениям');
                      }}
                    >
                      Применить ко всем упражнениям
                    </button>
                  </div>
                  {hasDetailedPrescriptions && (
                    <p className="muted">
                      Для сохранённой недельной схемы изменяйте отдых в упражнении.
                    </p>
                  )}
                </section>
              </div>
            </details>
          </ProgramSettingsPanel>
          <div className="program-builder-footer" hidden={settingsOpen}>
            <div className="program-builder-footer__summary">
              <span className="eyebrow">Шаг 3</span>
              <strong>
                {trainingCountLabel(days.length)} ·{' '}
                {days.reduce(
                  (total, day) =>
                    total + day.exercises.filter((exercise) => exercise.exercise_id > 0).length,
                  0,
                )}{' '}
                упр.
              </strong>
            </div>
            <button
              type="button"
              className="program-builder-footer__save"
              disabled={checkRecipient.isPending}
              onClick={openReview}
            >
              {editingTemplate || saveAsCopy ? 'Проверить и сохранить' : 'Проверить и назначить'}
            </button>
          </div>
          {reviewOpen && !settingsOpen && (
            <section
              className="program-builder-review"
              role="dialog"
              aria-modal="false"
              aria-labelledby={sectionId + '-review-title'}
            >
              <h3 id={sectionId + '-review-title'}>Проверка программы</h3>
              {targetTelegramId && !reviewIssues.length && (
                <p>{targetName || 'Клиент'} · Плана нет. Получит программу после подтверждения.</p>
              )}
              <strong>{title || 'Без названия'}</strong>
              <p>
                {trainingCountLabel(days.length)} · {totalExercises} упражнений
              </p>
              <p>
                Начало: {startDate} · {durationWeeks} нед.
              </p>
              <p>
                Расписание:{' '}
                {usesSequentialCycle
                  ? 'Последовательный цикл'
                  : effectiveScheduleWeekdays.map((day) => weekdayLabels[day]).join(', ')}
              </p>
              {reviewIssues.length ? (
                <div className="program-builder-review__errors" role="alert">
                  <strong>Исправьте перед сохранением:</strong>
                  <ul>
                    {reviewIssues.map((message, index) => (
                      <li key={index}>{message}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p role="status">Программа готова к сохранению.</p>
              )}
              {navigator.onLine === false && (
                <p role="alert">Нет соединения. Черновик остаётся на устройстве.</p>
              )}
              {replacingOwnProgram && (
                <p>При замене текущая программа будет отправлена в архив после подтверждения.</p>
              )}
              <div className="program-builder-review__actions">
                <button type="button" className="secondary" onClick={() => setReviewOpen(false)}>
                  Вернуться к редактированию
                </button>
                <button
                  type="button"
                  disabled={
                    Boolean(reviewIssues.length) || mutation.isPending || navigator.onLine === false
                  }
                  onClick={() => void submitReviewedProgram()}
                >
                  {mutation.isPending
                    ? 'Сохраняем…'
                    : saveAsCopy
                      ? 'Сохранить личную копию'
                      : editingTemplate
                        ? 'Сохранить изменения'
                        : 'Создать и назначить'}
                </button>
              </div>
            </section>
          )}
        </form>
      )}
      {guide && (
        <ExerciseGuideDialog
          exerciseId={guide.id}
          exerciseTitle={guide.title}
          onClose={() => setGuide(null)}
        />
      )}
    </Card>
  );
}
