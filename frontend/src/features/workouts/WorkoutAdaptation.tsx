import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, apiErrorDetailIncludes } from '../../shared/api/client';
import type {
  Workout,
  WorkoutAdaptationApply,
  WorkoutAdaptationPreview,
  WorkoutAdaptationRequest,
  WorkoutAlternative,
} from '../../shared/api/types';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Button,
  CloseIcon,
  Field,
  IconButton,
  Input,
  LoadingState,
  Select,
} from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { Icon } from '../../shared/ui/Icon';
import { useOnlineStatus } from '../../shared/ui/OnlineStatus';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';
import type { ActiveWorkoutMutation } from './activeWorkoutQueue';
import { ExerciseMediaAsset } from '../exercises/ExerciseMediaAsset';
import { rankExercisesForSearch } from '../exercises/exerciseSearch';
import { useEquipmentProfiles } from '../equipment/equipmentProfileState';
import { localizedEquipmentLabel } from '../../shared/equipmentLabels';
import { useRuntimeCapabilities } from '../../shared/runtime/runtime';

const EquipmentProfileSelect = lazy(() =>
  import('../equipment/EquipmentProfiles').then((module) => ({
    default: module.EquipmentProfileSelect,
  })),
);

type AdaptationReason = WorkoutAdaptationRequest['reason'];
type EquipmentId = NonNullable<WorkoutAdaptationRequest['available_equipment_ids']>[number];
type ErrorKind = 'validation' | 'preview' | 'apply' | 'conflict';

const reasons: ReadonlyArray<{
  value: AdaptationReason;
  label: string;
  description: string;
}> = [
  {
    value: 'limited_time',
    label: 'Мало времени',
    description: 'Сохраним главное и уберём менее приоритетные упражнения.',
  },
  {
    value: 'unavailable_equipment',
    label: 'Нет оборудования',
    description: 'Подберём проверенную замену для одного упражнения.',
  },
  {
    value: 'replace_exercise',
    label: 'Заменить упражнение',
    description: 'Вы выберете замену из проверенного каталога.',
  },
  {
    value: 'different_environment',
    label: 'Другое место',
    description: 'Проверим всю тренировку по доступному оборудованию.',
  },
  {
    value: 'pain_or_injury',
    label: 'Боль или травма',
    description: 'Без медицинских рекомендаций и автоматической замены.',
  },
];

const timePresets = [20, 30, 45, 60] as const;

const equipment: ReadonlyArray<{ value: EquipmentId; label: string }> = [
  { value: 'bodyweight', label: 'Собственный вес' },
  { value: 'dumbbell', label: 'Гантели' },
  { value: 'barbell', label: 'Штанга' },
  { value: 'bench', label: 'Скамья' },
  { value: 'cable', label: 'Тросовый блок' },
  { value: 'machine', label: 'Тренажёры' },
  { value: 'kettlebell', label: 'Гиря' },
  { value: 'cardio', label: 'Кардиооборудование' },
  { value: 'other', label: 'Другое' },
];

function alternativesPath(
  workoutId: number,
  workoutExerciseId: number,
  equipmentIds: EquipmentId[],
): string {
  const params = new URLSearchParams();
  equipmentIds.forEach((item) => params.append('available_equipment_ids', item));
  return `/api/v1/workouts/${workoutId}/exercises/${workoutExerciseId}/alternatives?${params}`;
}

function errorTitle(kind: ErrorKind): string {
  if (kind === 'conflict') return 'Тренировка уже изменилась';
  if (kind === 'apply') return 'Не удалось применить изменения';
  if (kind === 'preview') return 'Не удалось подготовить изменения';
  return 'Проверьте выбранные условия';
}

type WorkoutExercise = Workout['exercises'][number];

export function canReplaceRemaining(workout: Workout, item: WorkoutExercise) {
  const done = item.sets.filter((s) => s.is_completed).length;
  return (
    workout.status === 'in_progress' &&
    !workout.assigned_by_coach &&
    !item.prescription &&
    !item.superset_group &&
    !item.group_id &&
    item.metric_type !== 'cardio' &&
    done > 0 &&
    done < item.sets.length &&
    item.prescribed_sets === item.sets.length &&
    item.sets.every(
      (set, i) =>
        set.set_number === i + 1 &&
        set.set_kind === 'working' &&
        !set.planned_role &&
        (i < done
          ? set.is_completed
          : set.version === 1 &&
            !set.execution_mode &&
            !hasWorkoutExecutionEvidence({ ...item, sets: [set] })),
    )
  );
}

export function hasWorkoutExecutionEvidence(
  exercise: WorkoutExercise,
  pendingBySet?: { get(setId: number): ActiveWorkoutMutation | undefined },
): boolean {
  return exercise.sets.some((set) => {
    const pending = pendingBySet?.get(set.id)?.values;
    const hasSideFacts = (sides: WorkoutExercise['sets'][number]['sides']) =>
      sides &&
      [sides.left, sides.right].some(
        (side) =>
          side &&
          (side.is_completed ||
            side.actual_reps != null ||
            side.actual_weight != null ||
            side.rir != null ||
            side.reached_failure != null),
      );
    return Boolean(
      hasSideFacts(pending?.sides) ||
      hasSideFacts(set.sides) ||
      pending?.is_completed ||
      pending?.actual_reps != null ||
      pending?.actual_weight != null ||
      pending?.duration_minutes != null ||
      pending?.distance_km != null ||
      pending?.average_heart_rate_bpm != null ||
      pending?.heart_rate_zone != null ||
      pending?.rir != null ||
      pending?.reached_failure != null ||
      set.is_completed ||
      set.actual_reps != null ||
      set.actual_weight != null ||
      set.duration_minutes != null ||
      set.distance_km != null ||
      set.average_heart_rate_bpm != null ||
      set.heart_rate_zone != null ||
      set.rir != null ||
      set.reached_failure != null,
    );
  });
}

export function WorkoutAdaptation({
  workout,
  dateRestrictionRef,
  safetyOnly = false,
  safetyNoteOnly = false,
  entryContext = 'workout',
  initialTargetId,
  entryLabel,
}: {
  workout: Workout;
  dateRestrictionRef?: RefObject<HTMLParagraphElement | null>;
  safetyOnly?: boolean;
  safetyNoteOnly?: boolean;
  entryContext?: 'today' | 'workout';
  initialTargetId?: number;
  entryLabel?: string;
}) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const online = useOnlineStatus();
  const titleId = useId();
  const descriptionId = useId();
  const [open, setOpen] = useState(false);
  const { canMutateProfile } = useRuntimeCapabilities();
  const profiles = useEquipmentProfiles(open && !safetyOnly && canMutateProfile);
  const profilesReady = !canMutateProfile || (profiles.query.isSuccess && !profiles.query.isError);
  const [reason, setReason] = useState<AdaptationReason>(
    initialTargetId ? 'replace_exercise' : 'limited_time',
  );
  const [limit, limitTime] = useState(false);
  const [light, reduce] = useState(false);
  const [undo, setUndo] = useState<{ workout: number; id: number } | null>(null);
  const revert = useMutation({
    mutationFn: (id: number) =>
      api<Workout>('/api/v1/workouts/' + workout.id + '/adaptations/' + id + '/revert', {
        method: 'POST',
      }),
    onSuccess: async () => {
      setUndo(null);
      await queryClient.invalidateQueries({ queryKey: ['workout'] });
      toast('План восстановлен');
    },
    onError: () => toast('Не удалось вернуть план. Обновите тренировку и проверьте изменения.'),
  });
  const [timeBudget, setTimeBudget] = useState('30');
  const [targetId, setTargetId] = useState(initialTargetId ? String(initialTargetId) : '');
  const [replacementId, setReplacementId] = useState('');
  const [equipmentIds, setEquipmentIds] = useState<EquipmentId[]>([]);
  const [preview, setPreview] = useState<WorkoutAdaptationPreview | null>(null);
  const [error, setError] = useState<{ kind: ErrorKind; message: string } | null>(null);
  const [alternativesExpanded, setAlternativesExpanded] = useState(false);
  const [alternativeSearch, setAlternativeSearch] = useState('');
  const [alternativeFilters, setAlternativeFilters] = useState<string[]>([]);
  const activeReason: AdaptationReason = safetyOnly ? 'pain_or_injury' : reason;
  const availableReasons = safetyOnly
    ? reasons.filter((item) => item.value === 'pain_or_injury')
    : reasons;
  const selectedReason = reasons.find((item) => item.value === activeReason)!;
  const close = () => setOpen(false);
  const panelRef = useModalA11y<HTMLDivElement>(open, close, '.workout-adaptation-dialog__close');
  const restrictionRef = useRef<HTMLParagraphElement>(null);
  const focusRestriction = useEffectEvent(() => {
    // The usual focus target is gone when the date changes during selection.
    if (document.activeElement === document.body) {
      (restrictionRef.current ?? dateRestrictionRef?.current)?.focus();
    }
  });
  useEffect(() => {
    if (!open) return;
    return () => focusRestriction();
  }, [open]);

  const [appliedProfileKey, setAppliedProfileKey] = useState('');
  const profileKey =
    open && profiles.active ? `${profiles.active.id}:${profiles.query.data?.revision}` : '';
  if (profileKey !== appliedProfileKey) {
    setAppliedProfileKey(profileKey);
    if (open && appliedProfileKey) {
      setPreview(null);
      setReplacementId('');
    }
    if (profiles.active && profileKey) {
      const selected = new Set(profiles.active.equipment_ids ?? []);
      setEquipmentIds(
        equipment
          .filter((item) => item.value === 'bodyweight' || selected.has(item.value))
          .map((item) => item.value),
      );
      setReplacementId('');
      setPreview(null);
      setError(null);
    }
  }

  useEffect(() => {
    if (!error && !preview) return;
    panelRef.current
      ?.querySelector<HTMLElement>('.adaptation-error, .adaptation-preview h3')
      ?.focus();
  }, [error, preview, panelRef]);

  const needsEquipment = [
    'unavailable_equipment',
    'replace_exercise',
    'different_environment',
  ].includes(activeReason);
  const alternatives = useQuery({
    queryKey: [
      'workout',
      'adaptation-alternatives',
      workout.id,
      targetId,
      equipmentIds,
      profiles.query.data?.revision,
    ],
    queryFn: () =>
      api<WorkoutAlternative[]>(alternativesPath(workout.id, Number(targetId), equipmentIds)),
    enabled:
      open &&
      online &&
      profilesReady &&
      activeReason === 'replace_exercise' &&
      Boolean(targetId) &&
      equipmentIds.length > 0,
    retry: false,
  });

  const selectedTarget = useMemo(
    () => workout.exercises.find((item) => item.id === Number(targetId)),
    [targetId, workout.exercises],
  );
  const initialTarget = initialTargetId
    ? workout.exercises.find((item) => item.id === initialTargetId)
    : undefined;
  const isWorkoutInProgress = workout.status === 'in_progress';
  const initialTargetStarted =
    isWorkoutInProgress && initialTarget != null && hasWorkoutExecutionEvidence(initialTarget);
  const isQuickReplacement = Boolean(initialTargetId) && activeReason === 'replace_exercise';
  const showTargetSelector =
    !isQuickReplacement &&
    (activeReason === 'unavailable_equipment' || activeReason === 'replace_exercise');
  const showGenericAlternatives =
    activeReason === 'replace_exercise' &&
    !isQuickReplacement &&
    Boolean(targetId) &&
    equipmentIds.length > 0;
  const safetyBoundary = activeReason === 'pain_or_injury';
  const hasPreviewOrConflict = Boolean(preview) || error?.kind === 'conflict';
  const canApplyPreview = preview?.status === 'preview' && Boolean(preview.preview_token);

  const alternativeEquipmentOptions = useMemo(
    () => Array.from(new Set(alternatives.data?.flatMap((item) => item.equipment_ids) ?? [])),
    [alternatives.data],
  );
  const visibleAlternatives = useMemo(() => {
    const filtered = (alternatives.data ?? []).filter((item) =>
      alternativeFilters.every((id) => item.equipment_ids.includes(id)),
    );
    if (!alternativeSearch.trim()) return filtered;
    return rankExercisesForSearch(
      filtered.map((item) => ({
        id: item.exercise_id,
        title: item.title,
        aliases: item.aliases,
        equipment: item.equipment_ids.join(' '),
        item,
      })),
      alternativeSearch,
    ).map(({ item }) => item);
  }, [alternativeFilters, alternativeSearch, alternatives.data]);
  const displayedAlternatives = alternativesExpanded
    ? visibleAlternatives
    : visibleAlternatives.slice(0, 3);
  const selectedReplacementId =
    isQuickReplacement &&
    alternatives.data?.length &&
    !alternatives.data.some((item) => String(item.exercise_id) === replacementId)
      ? String(alternatives.data[0]?.exercise_id ?? '')
      : replacementId;

  const resetPreview = () => {
    setPreview(null);
    setError(null);
  };

  const resetDraft = () => {
    setReason('limited_time');
    reduce(false);
    limitTime(false);
    setTimeBudget('30');
    setTargetId('');
    setReplacementId('');
    setEquipmentIds([]);
    setPreview(null);
    setError(null);
    setAlternativesExpanded(false);
    setAlternativeSearch('');
    setAlternativeFilters([]);
  };

  const buildRequest = (): WorkoutAdaptationRequest | null => {
    if (activeReason === 'limited_time' || (activeReason === 'different_environment' && limit)) {
      const minutes = Number(timeBudget);
      if (!Number.isInteger(minutes) || minutes < 10 || minutes > 240) {
        setError({ kind: 'validation', message: 'Укажите от 10 до 240 минут.' });
        return null;
      }
      if (activeReason === 'limited_time')
        return {
          reason: activeReason,
          time_budget_minutes: minutes,
          ...(light ? { reduce_volume: true } : {}),
        };
    }
    if (activeReason === 'pain_or_injury') return { reason: activeReason };
    if (needsEquipment && equipmentIds.length === 0) {
      setError({
        kind: 'validation',
        message: 'Отметьте всё оборудование, которое сейчас доступно.',
      });
      return null;
    }
    if (activeReason === 'different_environment') {
      return {
        reason: activeReason,
        available_equipment_ids: equipmentIds,
        ...(limit ? { time_budget_minutes: Number(timeBudget) } : {}),
        ...(light ? { reduce_volume: true } : {}),
      };
    }
    if (!targetId) {
      setError({ kind: 'validation', message: 'Выберите упражнение.' });
      return null;
    }
    if (
      activeReason === 'replace_exercise' &&
      (!selectedReplacementId ||
        (isQuickReplacement &&
          !visibleAlternatives.some((item) => String(item.exercise_id) === selectedReplacementId)))
    ) {
      setError({
        kind: 'validation',
        message:
          alternatives.data?.length === 0
            ? 'Для выбранного оборудования нет проверенной замены. Измените условия.'
            : 'Выберите проверенную замену.',
      });
      return null;
    }
    return {
      reason: activeReason,
      ...(activeReason === 'replace_exercise' &&
      selectedTarget &&
      canReplaceRemaining(workout, selectedTarget)
        ? { remaining_only: true }
        : {}),
      target_workout_exercise_id: Number(targetId),
      replacement_exercise_id:
        activeReason === 'replace_exercise' ? Number(selectedReplacementId) : undefined,
      available_equipment_ids: equipmentIds,
    };
  };

  const previewMutation = useMutation({
    mutationFn: (request: WorkoutAdaptationRequest) =>
      api<WorkoutAdaptationPreview>(`/api/v1/workouts/${workout.id}/adaptations/preview`, {
        method: 'POST',
        body: request,
      }),
    onSuccess: (result) => {
      setPreview(result);
      setError(null);
    },
    onError: (reason) => {
      setPreview(null);
      setError({ kind: 'preview', message: reason.message });
    },
  });
  const applyMutation = useMutation({
    mutationFn: ({ request, token }: { request: WorkoutAdaptationRequest; token: string }) =>
      api<WorkoutAdaptationApply>(`/api/v1/workouts/${workout.id}/adaptations/apply`, {
        method: 'POST',
        body: { ...request, preview_token: token },
      }),
    onSuccess: async (result) => {
      if (result.adaptation_id && workout.status === 'planned' && !workout.assigned_by_coach)
        setUndo({ workout: workout.id, id: result.adaptation_id });
      trackProductEvent({
        name: 'workout_adaptation_completed',
        surface: productEventSurface(),
      });
      await queryClient.invalidateQueries({ queryKey: ['workout'] });
      toast('Изменения применены только к сегодняшней тренировке');
      setOpen(false);
      resetDraft();
    },
    onError: (reason) => {
      const conflict = reason instanceof ApiError && reason.status === 409;
      if (conflict) setPreview(null);
      setError({
        kind: conflict ? 'conflict' : 'apply',
        message: conflict
          ? 'Состав тренировки изменился после предпросмотра. Ваш выбор сохранён — обновите изменения перед применением.'
          : reason.message,
      });
    },
  });

  const requestPreview = () => {
    if (!online && !safetyOnly) {
      setError({ kind: 'preview', message: 'Замена требует подключения к интернету.' });
      return;
    }
    if (needsEquipment && !profilesReady) {
      setError({
        kind: 'preview',
        message: 'Не удалось проверить профиль оборудования. Обновите данные и повторите.',
      });
      return;
    }
    const request = buildRequest();
    if (!request) return;
    setError(null);
    previewMutation.mutate(request);
  };

  const resolvedEntryLabel =
    entryLabel ?? (safetyOnly ? 'Боль или травма во время тренировки' : 'Адаптировать тренировку');
  const dateRejected = [alternatives.error, previewMutation.error, applyMutation.error].some(
    (reason) =>
      reason instanceof ApiError &&
      reason.status === 409 &&
      apiErrorDetailIncludes(reason, 'только тренировку на сегодня'),
  );

  if (dateRejected || (initialTargetStarted && !canReplaceRemaining(workout, initialTarget))) {
    if (open) setOpen(false);
    return (
      <div
        className={`workout-adaptation-entry workout-adaptation-entry--${entryContext}`}
        data-testid="workout-adaptation-entry"
      >
        <p className="muted" role="status" tabIndex={-1} ref={restrictionRef}>
          {dateRejected
            ? 'Изменить тренировку можно только в тот день, на который она назначена.'
            : 'Замена недоступна: в этом упражнении уже есть фактические данные.'}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`workout-adaptation-entry workout-adaptation-entry--${entryContext}`}
      data-testid="workout-adaptation-entry"
    >
      <Button
        fullWidth={entryContext === 'today' || entryContext === 'workout'}
        type="button"
        variant={entryContext === 'today' ? 'ghost' : 'secondary'}
        disabled={!online && !safetyOnly}
        onClick={() => {
          trackProductEvent({
            name: 'workout_adaptation_started',
            surface: productEventSurface(),
          });
          if (initialTargetId && targetId !== String(initialTargetId)) {
            setReason('replace_exercise');
            setTargetId(String(initialTargetId));
            setReplacementId('');
            setAlternativesExpanded(false);
            setAlternativeSearch('');
            setAlternativeFilters([]);
            setEquipmentIds([]);
            resetPreview();
          }
          setOpen(true);
        }}
      >
        {resolvedEntryLabel}
      </Button>
      {undo?.workout === workout.id && workout.status === 'planned' && (
        <div className="adaptation-restoration">
          <p role="status">Только сегодня · Вариант применён</p>
          <Button
            type="button"
            variant="secondary"
            disabled={!online || revert.isPending}
            onClick={() => revert.mutate(undo.id)}
          >
            Вернуть план
          </Button>
        </div>
      )}
      {!online && !safetyOnly && (
        <p className="muted" role="status">
          Замена требует подключения к интернету. Текущая тренировка на устройстве не изменяется.
        </p>
      )}

      {open &&
        createPortal(
          <div
            className="modal app-section--design-v2 workout-adaptation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
          >
            <button
              className="modal__backdrop"
              type="button"
              aria-label="Закрыть адаптацию тренировки"
              onClick={close}
            />
            <div
              className="modal__panel workout-adaptation-dialog__panel"
              ref={panelRef}
              tabIndex={-1}
            >
              <header className="workout-adaptation-dialog__header">
                <div>
                  <span className="eyebrow">Только эта тренировка</span>
                  <h2 id={titleId}>
                    {initialTargetId
                      ? 'Заменить только в этой тренировке'
                      : 'Подстроить тренировку'}
                  </h2>
                  <p id={descriptionId}>
                    Сначала покажем точные изменения. Программа и будущие тренировки не изменятся.
                  </p>
                </div>
                <IconButton
                  className="workout-adaptation-dialog__close"
                  type="button"
                  aria-label="Закрыть адаптацию тренировки"
                  onClick={close}
                >
                  <CloseIcon />
                </IconButton>
              </header>

              <div
                className={`workout-adaptation-dialog__body ${isQuickReplacement ? 'workout-adaptation-dialog__body--quick' : ''} ${profiles.active ? 'workout-adaptation-dialog__body--profile' : ''}`}
              >
                {!safetyOnly && !isQuickReplacement && (
                  <fieldset className="adaptation-section adaptation-reasons">
                    <legend>Что изменилось сегодня?</legend>
                    <div className="adaptation-choice-grid">
                      {availableReasons.map((item) => (
                        <label
                          className={`adaptation-choice ${activeReason === item.value ? 'is-selected' : ''}`}
                          data-yfc-choice="compact"
                          key={item.value}
                        >
                          <input
                            type="radio"
                            name={`${titleId}-reason`}
                            value={item.value}
                            checked={activeReason === item.value}
                            onChange={() => {
                              setReason(item.value);
                              resetPreview();
                            }}
                          />
                          <span>
                            <strong>{item.label}</strong>
                            <small>{item.description}</small>
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}

                {activeReason === 'different_environment' && (
                  <fieldset className="adaptation-section">
                    <legend>Где тренируетесь?</legend>
                    <div className="adaptation-time__presets">
                      {(['Дома', 'В зале'] as const).map((text, i) => (
                        <Button
                          type="button"
                          variant="secondary"
                          key={text}
                          onClick={() => {
                            setEquipmentIds(
                              i
                                ? equipment.map((x) => x.value)
                                : ['bodyweight', 'dumbbell', 'bench'],
                            );
                            setReplacementId('');
                            resetPreview();
                          }}
                        >
                          {text}
                        </Button>
                      ))}
                    </div>
                    <p>Проверьте инвентарь ниже. Снимите отметки с занятого оборудования.</p>
                    <label>
                      <input
                        type="checkbox"
                        checked={limit}
                        onChange={(e) => {
                          limitTime(e.target.checked);
                          resetPreview();
                        }}
                      />{' '}
                      Ограничить время
                    </label>
                  </fieldset>
                )}
                {(activeReason === 'limited_time' ||
                  (activeReason === 'different_environment' && limit)) && (
                  <fieldset className="adaptation-section adaptation-time">
                    <legend>Сколько времени есть?</legend>
                    <p>Разминка и отдых сохраняются.</p>
                    <div className="adaptation-time__presets" aria-label="Бюджет времени">
                      {timePresets.map((minutes) => (
                        <Button
                          type="button"
                          variant="secondary"
                          aria-pressed={timeBudget === String(minutes)}
                          data-yfc-choice="compact"
                          key={minutes}
                          onClick={() => {
                            setTimeBudget(String(minutes));
                            resetPreview();
                          }}
                        >
                          {minutes} мин
                        </Button>
                      ))}
                    </div>
                    <Field
                      label="Свои минуты"
                      labelFor={`${titleId}-time-budget`}
                      hint="Минимум 10, максимум 240 минут."
                    >
                      <Input
                        id={`${titleId}-time-budget`}
                        type="number"
                        inputMode="numeric"
                        min={10}
                        max={240}
                        value={timeBudget}
                        onChange={(event) => {
                          setTimeBudget(event.target.value);
                          resetPreview();
                        }}
                      />
                    </Field>
                  </fieldset>
                )}

                {(activeReason === 'limited_time' || activeReason === 'different_environment') &&
                  !workout.assigned_by_coach && (
                    <fieldset className="adaptation-section">
                      <legend>Лёгкий день</legend>
                      <label>
                        <input
                          type="checkbox"
                          checked={light}
                          onChange={(e) => {
                            reduce(e.target.checked);
                            resetPreview();
                          }}
                        />{' '}
                        Снизить объём
                      </label>
                      {light && (
                        <p>
                          На один подход меньше в дополнительном упражнении. Разминка и паузы
                          сохраняются.
                        </p>
                      )}
                    </fieldset>
                  )}
                {showTargetSelector && (
                  <div className="adaptation-section">
                    <Field label="Какое упражнение изменить?" labelFor={`${titleId}-target`}>
                      <Select
                        id={`${titleId}-target`}
                        value={targetId}
                        onChange={(event) => {
                          setTargetId(event.target.value);
                          setReplacementId('');
                          resetPreview();
                        }}
                      >
                        <option value="">Выберите упражнение</option>
                        {workout.exercises.map((item) => (
                          <option
                            value={item.id}
                            key={item.id}
                            disabled={
                              isWorkoutInProgress &&
                              hasWorkoutExecutionEvidence(item) &&
                              !canReplaceRemaining(workout, item)
                            }
                          >
                            {item.exercise_title}
                            {isWorkoutInProgress && hasWorkoutExecutionEvidence(item)
                              ? ' — уже начато'
                              : ''}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                )}

                {isQuickReplacement && selectedTarget && (
                  <section
                    className="adaptation-original-card"
                    aria-labelledby={`${titleId}-original`}
                  >
                    <div className="adaptation-original-card__content">
                      <ExerciseMediaAsset
                        alt={`${selectedTarget.exercise_title}: изображение упражнения`}
                        className="adaptation-original-card__media"
                        height={72}
                        thumbnailUrl={selectedTarget.media_thumbnail_url}
                        thumbnailSources={selectedTarget.media_thumbnail_sources}
                        variant="thumbnail"
                        width={72}
                      />
                      <div>
                        <span className="eyebrow">Меняем</span>
                        <h3 id={`${titleId}-original`}>{selectedTarget.exercise_title}</h3>
                        <p>
                          {canReplaceRemaining(workout, selectedTarget)
                            ? 'Меняем только оставшиеся подходы. Выполненные останутся в истории. Вес выберите заново.'
                            : 'Подходы не начаты'}{' '}
                          · {selectedTarget.prescribed_sets} × {selectedTarget.prescribed_reps}
                        </p>
                      </div>
                    </div>
                  </section>
                )}

                {needsEquipment && (
                  <fieldset
                    className={`adaptation-section adaptation-equipment ${isQuickReplacement ? 'adaptation-equipment--quick' : ''}`}
                  >
                    <legend>Что доступно сейчас?</legend>
                    <Suspense fallback={<LoadingState />}>
                      <EquipmentProfileSelect enabled={canMutateProfile} />
                    </Suspense>
                    {profiles.active && (
                      <p>
                        Принадлежности из профиля:{' '}
                        {profiles.active.equipment_ids
                          ?.filter((id) => ['rack', 'pullup_bar', 'dip_bars'].includes(id))
                          .map((id) => localizedEquipmentLabel(id))
                          .join(' · ') || 'не выбраны'}
                        . Упражнения с неизвестным оборудованием могут быть исключены из проверенных
                        замен.
                      </p>
                    )}
                    <p>Отметьте всё подходящее оборудование.</p>
                    <div className="adaptation-equipment__grid">
                      {equipment.map((item) => (
                        <label
                          className={equipmentIds.includes(item.value) ? 'is-selected' : ''}
                          data-yfc-choice="compact"
                          key={item.value}
                        >
                          <input
                            type="checkbox"
                            checked={equipmentIds.includes(item.value)}
                            onChange={(event) => {
                              setEquipmentIds((current) =>
                                event.target.checked
                                  ? [...current, item.value]
                                  : current.filter((value) => value !== item.value),
                              );
                              setReplacementId('');
                              resetPreview();
                            }}
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}

                {showGenericAlternatives && (
                  <fieldset className="adaptation-section adaptation-alternatives">
                    <legend>Проверенная замена для «{selectedTarget?.exercise_title}»</legend>
                    <p>Совместимость задана в каталоге, а не только совпадением основной мышцы.</p>
                    {alternatives.isLoading ? (
                      <p className="adaptation-inline-status" role="status">
                        Ищем подходящие варианты…
                      </p>
                    ) : alternatives.isError ? (
                      <div className="adaptation-inline-error" role="alert">
                        <span>{(alternatives.error as Error).message}</span>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void alternatives.refetch()}
                        >
                          Повторить
                        </Button>
                      </div>
                    ) : alternatives.data?.length ? (
                      <div className="adaptation-alternatives__list">
                        {alternatives.data.map((item) => (
                          <label
                            className={`adaptation-choice ${selectedReplacementId === String(item.exercise_id) ? 'is-selected' : ''}`}
                            data-yfc-choice="compact"
                            key={item.exercise_id}
                          >
                            <input
                              type="radio"
                              name={`${titleId}-alternative`}
                              value={item.exercise_id}
                              checked={selectedReplacementId === String(item.exercise_id)}
                              onChange={(event) => {
                                setReplacementId(event.target.value);
                                resetPreview();
                              }}
                            />
                            <span>
                              <strong>{item.title}</strong>
                              <small>
                                {item.equipment_ids
                                  .map(
                                    (id) =>
                                      equipment.find((entry) => entry.value === id)?.label ?? id,
                                  )
                                  .join(' · ')}
                              </small>
                            </span>
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="adaptation-inline-status">
                        Для выбранного оборудования нет проверенной замены. Измените условия или
                        оставьте упражнение без изменений.
                      </p>
                    )}
                  </fieldset>
                )}

                {isQuickReplacement && targetId && equipmentIds.length > 0 && (
                  <fieldset className="adaptation-section adaptation-alternatives">
                    <legend>Проверенные варианты</legend>
                    <div className="adaptation-alternatives__heading">
                      <p>Вес выберите заново. Выполненные подходы останутся в истории.</p>
                      {alternatives.data && alternatives.data.length > 3 && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setAlternativesExpanded((current) => !current)}
                        >
                          {alternativesExpanded ? 'Свернуть' : 'Все подходящие'}
                        </Button>
                      )}
                    </div>

                    {(alternativesExpanded || (alternatives.data?.length ?? 0) <= 3) &&
                    alternatives.data?.length ? (
                      <>
                        <label className="sr-only" htmlFor={`${titleId}-alternative-search`}>
                          Поиск по полному ответу сервиса
                        </label>
                        <Input
                          id={`${titleId}-alternative-search`}
                          type="search"
                          placeholder="Поиск по каталогу"
                          value={alternativeSearch}
                          onChange={(event) => {
                            resetPreview();
                            setAlternativeSearch(event.target.value);
                          }}
                        />
                        {alternativeEquipmentOptions.length > 0 && (
                          <div
                            className="adaptation-alternatives__filters"
                            aria-label="Фильтр по оборудованию"
                          >
                            {alternativeEquipmentOptions.map((id) => (
                              <Button
                                className="adaptation-alternatives__filter"
                                data-yfc-choice="compact"
                                type="button"
                                variant="ghost"
                                aria-pressed={alternativeFilters.includes(id)}
                                key={id}
                                onClick={() => {
                                  resetPreview();
                                  setAlternativeFilters((current) =>
                                    current.includes(id)
                                      ? current.filter((value) => value !== id)
                                      : [...current, id],
                                  );
                                }}
                              >
                                {equipment.find((entry) => entry.value === id)?.label ??
                                  localizedEquipmentLabel(id)}
                              </Button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : null}

                    {alternatives.isLoading ? (
                      <p className="adaptation-inline-status" role="status">
                        Ищем подходящие варианты…
                      </p>
                    ) : alternatives.isError ? (
                      <div className="adaptation-inline-error" role="alert">
                        <span>{(alternatives.error as Error).message}</span>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void alternatives.refetch()}
                        >
                          Повторить
                        </Button>
                      </div>
                    ) : alternatives.data?.length === 0 ? (
                      <p className="adaptation-inline-status">
                        Для выбранного оборудования нет проверенной замены. Измените условия или
                        оставьте упражнение без изменений.
                      </p>
                    ) : alternatives.data?.length && displayedAlternatives.length === 0 ? (
                      <p className="adaptation-inline-status">
                        Нет подходящих замен. Измените поиск или фильтр.
                      </p>
                    ) : (
                      <div className="adaptation-alternatives__list">
                        {displayedAlternatives.map((item) => (
                          <label
                            className={`adaptation-alternative-card ${selectedReplacementId === String(item.exercise_id) ? 'is-selected' : ''}`}
                            data-yfc-choice="compact"
                            key={item.exercise_id}
                          >
                            <input
                              type="radio"
                              name={`${titleId}-alternative`}
                              value={item.exercise_id}
                              checked={selectedReplacementId === String(item.exercise_id)}
                              onChange={(event) => {
                                setReplacementId(event.target.value);
                                resetPreview();
                              }}
                            />
                            <ExerciseMediaAsset
                              alt=""
                              className="adaptation-alternative-card__media"
                              height={56}
                              thumbnailUrl={item.media_thumbnail_url}
                              thumbnailSources={item.media_thumbnail_sources}
                              variant="thumbnail"
                              width={56}
                            />
                            <span className="adaptation-alternative-card__body">
                              <strong>{item.title}</strong>
                              <span className="adaptation-alternative-card__equipment">
                                {item.equipment_ids
                                  .map(
                                    (id) =>
                                      equipment.find((entry) => entry.value === id)?.label ?? id,
                                  )
                                  .join(' · ')}
                              </span>
                              <small>
                                {item.reason_keys?.includes('curated_pair')
                                  ? 'Проверенная пара'
                                  : item.reason_keys?.includes('movement_pattern') &&
                                      item.reason_keys.includes('primary_muscle')
                                    ? 'Совпадают движение и основные мышцы'
                                    : 'Допустимо при выбранном оборудовании'}
                                {item.reason_keys?.includes('previously_performed')
                                  ? ' · Выполняли раньше'
                                  : ''}
                              </small>
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </fieldset>
                )}

                {safetyBoundary && (
                  <div className="adaptation-safety-note">
                    <strong>Не подбираем «лечебную» замену</strong>
                    <p>
                      {safetyNoteOnly
                        ? 'Рекомендации доступны только в день тренировки.'
                        : 'При боли приложение покажет только безопасную границу сценария.'}{' '}
                      Диагноз и упражнение для восстановления должен определять квалифицированный
                      специалист.
                    </p>
                  </div>
                )}

                {error && (
                  <div className="adaptation-error" role="alert" tabIndex={-1}>
                    <strong>{errorTitle(error.kind)}</strong>
                    <p>{error.message}</p>
                  </div>
                )}

                {undo?.workout === workout.id && workout.status === 'planned' && (
                  <div>
                    <p role="status">Только сегодня · Вариант применён</p>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!online || revert.isPending}
                      onClick={() => revert.mutate(undo.id)}
                    >
                      Вернуть план
                    </Button>
                  </div>
                )}
                {!online && !safetyOnly && (
                  <p className="adaptation-inline-status" role="status">
                    Замена требует подключения. После восстановления связи повторно загрузите
                    тренировку перед подтверждением.
                  </p>
                )}

                {preview && (
                  <section
                    className={`adaptation-preview is-${preview.status}`}
                    aria-labelledby={`${titleId}-preview`}
                    aria-live="polite"
                  >
                    <header>
                      <span className="eyebrow">Предпросмотр</span>
                      <h3 id={`${titleId}-preview`} tabIndex={-1}>
                        {preview.status === 'safety_stop'
                          ? 'Безопасность прежде всего'
                          : preview.status === 'no_changes'
                            ? 'План остаётся прежним'
                            : 'Что изменится'}
                      </h3>
                      <p>{preview.message}</p>
                      {preview.time_budget_minutes != null &&
                        preview.adapted_estimated_minutes > preview.time_budget_minutes && (
                          <p role="status">
                            Нужно около {preview.adapted_estimated_minutes} мин. В лимит{' '}
                            {preview.time_budget_minutes} мин не помещаются основные упражнения,
                            разминка и отдых.
                          </p>
                        )}
                      {preview.status === 'preview' && (
                        <p>
                          По плану около {preview.original_estimated_minutes} мин. После изменений —
                          около {preview.adapted_estimated_minutes} мин. Следующее занятие останется
                          по плану.
                        </p>
                      )}
                      <p className="adaptation-preview__reason">
                        Причина: <strong>{selectedReason.label}</strong>
                      </p>
                    </header>
                    {preview.status !== 'safety_stop' && (
                      <div
                        className="adaptation-diff"
                        role="list"
                        aria-label="Сравнение тренировки"
                      >
                        <div className="adaptation-diff__row" role="listitem">
                          <span>Расчётное время</span>
                          <span className="adaptation-diff__values">
                            <span>{preview.original_estimated_minutes} мин</span>
                            <Icon name="arrow-right" size={16} />
                            <strong>{preview.adapted_estimated_minutes} мин</strong>
                          </span>
                        </div>
                        {preview.changes.map((change) => (
                          <div
                            className="adaptation-diff__row adaptation-diff__row--exercise"
                            role="listitem"
                            key={`${change.kind}-${change.workout_exercise_id}`}
                          >
                            <span>Упражнение</span>
                            <span className="adaptation-diff__values">
                              <span>{change.from_title}</span>
                              <Icon name="arrow-right" size={16} />
                              <strong>
                                {change.kind === 'removed'
                                  ? 'Убрать'
                                  : change.kind === 'reduced'
                                    ? change.to_sets + ' вместо ' + change.from_sets + ' подх.'
                                    : change.to_title}
                              </strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {preview.time_budget_minutes != null &&
                      preview.status === 'preview' &&
                      preview.adapted_exercises?.length > 0 && (
                        <p>
                          Останутся в тренировке:{' '}
                          {preview.adapted_exercises.map((item) => item.title).join(' · ')}
                        </p>
                      )}
                    {preview.warnings.map((warning) => (
                      <p className="adaptation-warning" key={warning}>
                        {warning}
                      </p>
                    ))}
                  </section>
                )}
              </div>

              <footer className="workout-adaptation-dialog__footer">
                {safetyNoteOnly ? (
                  <Button type="button" variant="secondary" onClick={close}>
                    Вернуться к тренировке
                  </Button>
                ) : isQuickReplacement ? (
                  <>
                    <div className="workout-adaptation-dialog__choice-row">
                      <Button
                        type="button"
                        disabled={!online || previewMutation.isPending || applyMutation.isPending}
                        aria-busy={previewMutation.isPending}
                        onClick={requestPreview}
                      >
                        {previewMutation.isPending
                          ? 'Считаем…'
                          : hasPreviewOrConflict
                            ? 'Обновить изменения'
                            : 'Показать изменения'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={applyMutation.isPending}
                        onClick={close}
                      >
                        Отмена
                      </Button>
                    </div>
                    {canApplyPreview && (
                      <Button
                        type="button"
                        disabled={!online || previewMutation.isPending || applyMutation.isPending}
                        aria-busy={applyMutation.isPending}
                        onClick={() => {
                          const request = buildRequest();
                          if (!request) return;
                          applyMutation.mutate({ request, token: preview.preview_token! });
                        }}
                      >
                        {applyMutation.isPending ? 'Применяем…' : 'Применить только сегодня'}
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={applyMutation.isPending}
                      onClick={close}
                    >
                      Отмена
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!online || previewMutation.isPending || applyMutation.isPending}
                      aria-busy={previewMutation.isPending}
                      onClick={requestPreview}
                    >
                      {previewMutation.isPending
                        ? 'Считаем…'
                        : hasPreviewOrConflict
                          ? 'Обновить изменения'
                          : safetyBoundary
                            ? 'Показать рекомендации'
                            : 'Показать изменения'}
                    </Button>
                    {canApplyPreview && (
                      <Button
                        type="button"
                        disabled={!online || previewMutation.isPending || applyMutation.isPending}
                        aria-busy={applyMutation.isPending}
                        onClick={() => {
                          const request = buildRequest();
                          if (!request) return;
                          applyMutation.mutate({ request, token: preview.preview_token! });
                        }}
                      >
                        {applyMutation.isPending ? 'Применяем…' : 'Применить'}
                      </Button>
                    )}
                  </>
                )}
              </footer>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
