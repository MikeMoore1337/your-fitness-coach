import './catalogSearch.css';
import { Icon } from '../../shared/ui/Icon';
import { DateInput } from '../../shared/ui/PickerInput';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { CoachAssignedProgram, Exercise } from '../../shared/api/types';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Badge,
  Card,
  CloseIcon,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { useRuntimeCapabilities } from '../../shared/runtime/runtime';
import { useExerciseGuide } from './useExerciseGuide';
import { ExerciseGuideDialog } from './ExerciseGuideDialog';
import { ExerciseMediaAsset } from './ExerciseMediaAsset';
import { exerciseCountLabel } from '../programs/programDefaults';
import { rankExercisesForSearch } from './exerciseSearch';
import {
  AvailabilityControl,
  EquipmentProfileSelect,
  EquipmentProfilesManager,
} from '../equipment/EquipmentProfiles';
import {
  equipmentAvailability,
  equipmentNeedsReview,
  useEquipmentProfiles,
} from '../equipment/equipmentProfileState';
import {
  equipmentLabels,
  localizedEquipmentDisplayLabel,
  localizedEquipmentLabel,
} from '../../shared/equipmentLabels';

const difficultyLabels: Record<Exercise['difficulty_level'], string> = {
  beginner: 'Начальный',
  intermediate: 'Средний',
  advanced: 'Продвинутый',
};

const weekdayLabels = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const PAGE_SIZE = 24;
const emptyFilters = { muscle: '', equipment: '', difficulty: '' };
type Filters = typeof emptyFilters;
type FilterKey = keyof Filters;
const relaxOrder: FilterKey[] = ['difficulty', 'equipment', 'muscle'];

function matchesFilters(item: Exercise, { muscle, equipment, difficulty }: Filters) {
  return (
    (!muscle ||
      (muscle.startsWith('legacy:')
        ? item.primary_muscle === muscle.slice(7)
        : item.primary_muscle_ids?.includes(muscle))) &&
    (!equipment ||
      (equipment.startsWith('legacy:')
        ? item.equipment === equipment.slice(7)
        : item.equipment_ids?.includes(equipment))) &&
    (!difficulty || item.difficulty_level === difficulty)
  );
}

function usefulRelaxation(candidates: Exercise[], filters: Filters) {
  for (const key of relaxOrder) {
    if (!filters[key]) continue;
    const remaining = { ...filters, [key]: '' };
    const count = candidates.filter((item) => matchesFilters(item, remaining)).length;
    if (count) return { key, count };
  }
  return undefined;
}

type AssignmentScope = 'next_workout' | 'current_block' | 'future_program';

const isCardioMetric = (metricType: Exercise['metric_type']) => metricType === 'cardio';

export function ExerciseCatalog({
  canCreate = false,
  canAssign = false,
  targetTelegramId,
  initialExerciseSlug,
}: {
  canCreate?: boolean;
  canAssign?: boolean;
  targetTelegramId?: number | null;
  initialExerciseSlug?: string | null;
}) {
  const { toast, confirm } = useFeedback();
  const queryClient = useQueryClient();
  const { canMutateProfile } = useRuntimeCapabilities();
  const profileEnabled = !canAssign && !targetTelegramId && canMutateProfile;
  const { active: activeProfile, query: profilesQuery } = useEquipmentProfiles(profileEnabled);
  const [availability, setAvailability] = useState<'available' | 'all'>('available');
  const [search, setSearch] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [isCompactViewport, setIsCompactViewport] = useState(
    () =>
      typeof window !== 'undefined' && (window.matchMedia?.('(max-width: 899px)').matches ?? false),
  );
  const [filters, setFilters] = useState(emptyFilters);
  const [draft, setDraft] = useState<Filters | null>(null);
  const filterPanel = useModalA11y<HTMLDivElement>(draft !== null, () => setDraft(null), 'select');
  const resultsRef = useRef<HTMLParagraphElement>(null);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  const [dismissedInitialGuide, setDismissedInitialGuide] = useState<string | null>(null);
  const [assignment, setAssignment] = useState<Exercise | null>(null);
  const [assignmentClientId, setAssignmentClientId] = useState(0);
  const [assignmentProgramId, setAssignmentProgramId] = useState(0);
  const [assignmentSets, setAssignmentSets] = useState(3);
  const [assignmentReps, setAssignmentReps] = useState('8-12');
  const [assignmentDuration, setAssignmentDuration] = useState(30);
  const [assignmentRest, setAssignmentRest] = useState(90);
  const [assignmentDay, setAssignmentDay] = useState(1);
  const [assignmentScope, setAssignmentScope] = useState<AssignmentScope>('next_workout');
  const [assignmentEffectiveDate, setAssignmentEffectiveDate] = useState('');
  const [assignmentNotes, setAssignmentNotes] = useState('');
  const [assignmentSupersetGroup, setAssignmentSupersetGroup] = useState<number | ''>('');
  const [assignmentSupersetOrder, setAssignmentSupersetOrder] = useState<1 | 2>(1);
  const [assignmentReason, setAssignmentReason] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newMuscle, setNewMuscle] = useState('');
  const [newEquipment, setNewEquipment] = useState('');
  const [newDifficulty, setNewDifficulty] = useState<Exercise['difficulty_level']>('intermediate');
  const [newMetricType, setNewMetricType] = useState<'strength' | 'cardio'>('strength');
  const assignmentPanelRef = useModalA11y<HTMLDivElement>(Boolean(assignment), () =>
    setAssignment(null),
  );
  const rows = useQuery({
    queryKey: ['exercises'],
    queryFn: () => api<Exercise[]>('/api/v1/programs/exercises'),
  });
  const initialGuide = useMemo(() => {
    if (!initialExerciseSlug || initialExerciseSlug === dismissedInitialGuide) return null;
    return (
      rows.data?.find(
        (item) =>
          !item.is_custom && (item.canonical_slug ?? item.slug ?? null) === initialExerciseSlug,
      ) ?? null
    );
  }, [dismissedInitialGuide, initialExerciseSlug, rows.data]);
  const navigation = useExerciseGuide(rows.data);
  const visibleGuide = navigation.current ?? initialGuide;
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 899px)');
    if (!media) return;
    const update = () => {
      setIsCompactViewport(media.matches);
      if (!media.matches) setDraft(null);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const coachPrograms = useQuery({
    queryKey: ['coach', 'programs'],
    queryFn: () => api<CoachAssignedProgram[]>('/api/v1/coach/assigned-programs'),
    enabled: canAssign,
  });
  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      api(path, { method, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['exercises'] });
      setNewTitle('');
      setNewMuscle('');
      setNewEquipment('');
      setNewDifficulty('intermediate');
      setNewMetricType('strength');
      toast('Каталог обновлён');
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });

  const muscleOptions = useMemo(() => {
    const values = new Map<string, string>();
    for (const exercise of rows.data ?? []) {
      const ids = exercise.primary_muscle_ids ?? [];
      if (ids.length) {
        for (const id of ids) values.set(id, exercise.primary_muscle || id);
      } else if (exercise.primary_muscle) {
        values.set(`legacy:${exercise.primary_muscle}`, exercise.primary_muscle);
      }
    }
    return [...values].sort((left, right) => left[1].localeCompare(right[1], 'ru'));
  }, [rows.data]);

  const equipmentOptions = useMemo(() => {
    const values = new Map<string, string>();
    for (const exercise of rows.data ?? []) {
      const ids = exercise.equipment_ids ?? [];
      if (ids.length) {
        for (const id of ids) {
          values.set(
            id,
            equipmentLabels[id] ??
              localizedEquipmentLabel(exercise.equipment) ??
              'Неизвестное оборудование',
          );
        }
      } else if (exercise.equipment) {
        const label = localizedEquipmentLabel(exercise.equipment);
        if (label) values.set(`legacy:${exercise.equipment}`, label);
      }
    }
    return [...values].sort((left, right) => left[1].localeCompare(right[1], 'ru'));
  }, [rows.data]);

  const candidates = useMemo(
    () => rankExercisesForSearch(rows.data ?? [], search),
    [rows.data, search],
  );
  const { filtered, hiddenCount, relax } = useMemo(() => {
    const visible = (item: Exercise) =>
      !activeProfile ||
      availability === 'all' ||
      equipmentAvailability(item, activeProfile) !== 'unavailable';
    const matching = candidates.filter((item) => matchesFilters(item, filters));
    const filtered = matching.filter(visible);
    // Suggest a single change only if the resulting set is accessible with the same profile.
    const relax = filtered.length
      ? undefined
      : usefulRelaxation(candidates.filter(visible), filters);
    return { filtered, hiddenCount: matching.length - filtered.length, relax };
  }, [activeProfile, availability, candidates, filters]);

  const assignablePrograms = useMemo(
    () => (coachPrograms.data ?? []).filter((item) => item.is_active && item.workouts_planned > 0),
    [coachPrograms.data],
  );
  const assignmentClients = useMemo(
    () => [
      ...new Map(
        assignablePrograms.map((item) => [
          item.client_id,
          {
            id: item.client_id,
            name:
              item.client_full_name ||
              (item.client_username
                ? `@${item.client_username}`
                : String(item.client_telegram_user_id)),
            telegramUserId: item.client_telegram_user_id,
            username: item.client_username,
          },
        ]),
      ).values(),
    ],
    [assignablePrograms],
  );
  const activeAssignmentClientId = assignmentClients.some((item) => item.id === assignmentClientId)
    ? assignmentClientId
    : (assignablePrograms.find((item) => item.client_telegram_user_id === targetTelegramId)
        ?.client_id ??
      assignmentClients[0]?.id ??
      0);
  const clientPrograms = assignablePrograms.filter(
    (item) => item.client_id === activeAssignmentClientId,
  );
  const activeAssignmentProgramId = clientPrograms.some((item) => item.id === assignmentProgramId)
    ? assignmentProgramId
    : (clientPrograms[0]?.id ?? 0);
  const activeAssignmentProgram = clientPrograms.find(
    (item) => item.id === activeAssignmentProgramId,
  );
  const activeAssignmentClient = assignmentClients.find(
    (item) => item.id === activeAssignmentClientId,
  );
  const activeProgramLifecycle = useQuery({
    queryKey: ['assigned-program', activeAssignmentProgramId, 'lifecycle'],
    queryFn: () =>
      api<{ current_block: { title: string } | null }>(
        `/api/v1/programs/assigned/${activeAssignmentProgramId}/lifecycle`,
      ),
    enabled:
      Boolean(assignment) && assignmentScope === 'current_block' && activeAssignmentProgramId > 0,
  });

  const assignmentMutation = useMutation({
    mutationFn: () => {
      if (!assignment || !activeAssignmentClientId || !activeAssignmentProgramId)
        throw new Error('Выберите клиента и программу');
      if (!assignmentReason.trim()) throw new Error('Укажите причину изменения программы');
      if (assignmentScope === 'future_program' && !assignmentEffectiveDate)
        throw new Error('Выберите дату начала изменения');
      if (assignmentScope === 'current_block' && !activeProgramLifecycle.data?.current_block)
        throw new Error('У клиента нет активного тренировочного блока');
      return api<{ workouts_updated: number; current_revision_number: number }>(
        `/api/v1/coach/clients/${activeAssignmentClientId}/programs/${activeAssignmentProgramId}/exercises`,
        {
          method: 'POST',
          body: {
            expected_revision_number: activeAssignmentProgram?.current_revision_number ?? 0,
            effective_scope: assignmentScope,
            effective_date: assignmentScope === 'future_program' ? assignmentEffectiveDate : null,
            exercise_id: assignment.id,
            day_number: assignmentScope === 'next_workout' ? null : assignmentDay,
            prescribed_sets: assignment.metric_type === 'cardio' ? null : assignmentSets,
            prescribed_reps: assignment.metric_type === 'cardio' ? null : assignmentReps,
            prescribed_duration_minutes:
              assignment.metric_type === 'cardio' ? assignmentDuration : null,
            rest_seconds: assignmentRest,
            notes: assignmentNotes || null,
            superset_group:
              assignment.metric_type === 'cardio' ? null : assignmentSupersetGroup || null,
            superset_order:
              assignment.metric_type === 'cardio' || !assignmentSupersetGroup
                ? null
                : assignmentSupersetOrder,
            reason: assignmentReason.trim() || null,
          },
        },
      );
    },
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['coach', 'programs'] }),
        queryClient.invalidateQueries({
          queryKey: ['assigned-program', activeAssignmentProgramId],
        }),
        queryClient.invalidateQueries({ queryKey: ['workout'] }),
      ]);
      toast(
        `Правка сохранена в версии v${result.current_revision_number}; ` +
          `затронуто тренировок: ${result.workouts_updated}`,
      );
      setAssignment(null);
      setAssignmentNotes('');
      setAssignmentSupersetGroup('');
      setAssignmentReason('');
    },
    onError: async (reason) => {
      if (reason instanceof ApiError && reason.status === 409) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['coach', 'programs'] }),
          queryClient.invalidateQueries({
            queryKey: ['assigned-program', activeAssignmentProgramId],
          }),
        ]);
        toast('Программа уже изменилась. Данные обновлены — повторите правку.', 'error');
        return;
      }
      toast(
        'Не удалось сохранить правку программы. Проверьте данные и повторите попытку.',
        'error',
      );
    },
  });

  const compactFilters = isCompactViewport || Boolean(visibleGuide);
  const filterLabels: Record<FilterKey, string> = {
    muscle: muscleOptions.find(([value]) => value === filters.muscle)?.[1] ?? 'Мышцы',
    equipment:
      equipmentOptions.find(([value]) => value === filters.equipment)?.[1] ?? 'Оборудование',
    difficulty: difficultyLabels[filters.difficulty as Exercise['difficulty_level']] ?? 'Уровень',
  };
  const applied = relaxOrder.filter((key) => filters[key]).reverse();
  function commitFilters(next: Filters, focus = false) {
    setFilters(next);
    setVisibleLimit(PAGE_SIZE);
    if (focus) resultsRef.current?.focus();
  }
  function changeFilter(key: FilterKey, value: string) {
    if (draft) setDraft({ ...draft, [key]: value });
    else commitFilters({ ...filters, [key]: value });
  }
  const removeFilter = (key: FilterKey) => commitFilters({ ...filters, [key]: '' }, true);
  const { muscle, equipment, difficulty } = draft ?? filters;

  const filterControls = (
    <div className="exercise-catalog__filters" aria-label="Фильтры упражнений">
      <label className="field">
        <span>Мышцы</span>
        <select
          data-glass=""
          data-glass-variant="tinted"
          data-glass-interactive=""
          value={muscle}
          onChange={(event) => {
            changeFilter('muscle', event.target.value);
          }}
        >
          <option value="">Все группы</option>
          {muscleOptions.map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Оборудование</span>
        <select
          data-glass=""
          data-glass-variant="tinted"
          data-glass-interactive=""
          value={equipment}
          onChange={(event) => {
            changeFilter('equipment', event.target.value);
          }}
        >
          <option value="">Любое</option>
          {equipmentOptions.map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Уровень</span>
        <select
          data-glass=""
          data-glass-variant="tinted"
          data-glass-interactive=""
          value={difficulty}
          onChange={(event) => {
            changeFilter('difficulty', event.target.value);
          }}
        >
          <option value="">Любой</option>
          {Object.entries(difficultyLabels).map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  const createExercisePanel = canCreate ? (
    <details className="exercise-create compact-disclosure">
      <summary className="yfc-disclosure-summary">
        <span>
          <strong>Создать своё упражнение</strong>
          <small>
            {targetTelegramId
              ? 'Персонально для выбранного клиента'
              : 'Если подходящего движения нет в каталоге'}
          </small>
        </span>
        <DisclosureIcon />
      </summary>
      <form
        className="exercise-create__form"
        onSubmit={(event) => {
          event.preventDefault();
          mutation.mutate({
            path: '/api/v1/programs/exercises',
            method: 'POST',
            body: {
              title: newTitle,
              primary_muscle: newMuscle || null,
              equipment: newEquipment || null,
              difficulty_level: newDifficulty,
              metric_type: newMetricType,
              target_telegram_user_id: targetTelegramId || null,
            },
          });
        }}
      >
        <label className="field exercise-create__title">
          <span>Название</span>
          <input
            value={newTitle}
            maxLength={128}
            onChange={(event) => setNewTitle(event.target.value)}
            required
          />
        </label>
        <label className="field">
          <span>Основная мышечная группа</span>
          <input
            value={newMuscle}
            maxLength={64}
            onChange={(event) => setNewMuscle(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Оборудование</span>
          <input
            value={newEquipment}
            maxLength={64}
            onChange={(event) => setNewEquipment(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Уровень</span>
          <select
            value={newDifficulty}
            onChange={(event) =>
              setNewDifficulty(event.target.value as Exercise['difficulty_level'])
            }
          >
            {Object.entries(difficultyLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Как записывать результат</span>
          <select
            value={newMetricType}
            onChange={(event) => setNewMetricType(event.target.value as 'strength' | 'cardio')}
          >
            <option value="strength">Вес и повторения</option>
            <option value="cardio">Время и дистанция</option>
          </select>
        </label>
        <button disabled={mutation.isPending}>
          {mutation.isPending ? 'Создаём…' : 'Создать упражнение'}
        </button>
      </form>
    </details>
  ) : null;

  const resultCount =
    !rows.isLoading && !rows.error ? (
      <p className="exercise-catalog__count" aria-live="polite" tabIndex={-1} ref={resultsRef}>
        Найдено: <strong>{filtered.length}</strong>
        {hiddenCount > 0 && (
          <>
            {' '}
            · Скрыто: <strong>{hiddenCount}</strong>
          </>
        )}
      </p>
    ) : null;

  const canShowAll = Boolean(activeProfile && availability === 'available');
  const catalogResults = rows.isLoading ? (
    <LoadingState />
  ) : rows.error ? (
    <ErrorState message={(rows.error as Error).message} retry={() => void rows.refetch()} />
  ) : !rows.data?.length ? (
    <EmptyState
      title="В каталоге пока нет упражнений"
      text="Здесь появятся доступные упражнения."
    />
  ) : filtered.length === 0 ? (
    <>
      <EmptyState
        title={relax ? 'Упражнений с такими фильтрами нет' : 'Ничего не найдено'}
        text={
          relax
            ? `Без фильтра «${filterLabels[relax.key]}» найдётся ${exerciseCountLabel(relax.count)}. Запрос и остальные условия сохранятся.`
            : hiddenCount
              ? 'Совпадения скрыты профилем оборудования.'
              : 'Попробуйте название мышцы или инвентаря. Например, «грудь гантели».'
        }
      />
      {relax && (
        <button type="button" className="primary" onClick={() => removeFilter(relax.key)}>
          Убрать фильтр «{filterLabels[relax.key]}»
        </button>
      )}
      {canShowAll && hiddenCount > 0 && (
        <button type="button" className="secondary" onClick={() => setAvailability('all')}>
          Показать все упражнения
        </button>
      )}
    </>
  ) : (
    <>
      <div className="exercise-catalog-list" aria-live="polite">
        {filtered.slice(0, visibleLimit).map((exercise) => (
          <article className="exercise-catalog-item" key={exercise.id}>
            <button
              aria-label={`${exercise.has_guide ? 'Техника и детали' : 'Подробнее'}: ${exercise.title}`}
              className="exercise-catalog-item__main"
              type="button"
              data-yfc-choice="compact"
              aria-current={visibleGuide?.id === exercise.id ? 'true' : undefined}
              onClick={() => navigation.open(exercise)}
            >
              <ExerciseMediaAsset
                animationUrl={exercise.media_animation_url}
                alt={`${exercise.title}: изображение упражнения`}
                className="exercise-catalog-item__thumb"
                thumbnailUrl={exercise.media_thumbnail_url}
                thumbnailSources={exercise.media_thumbnail_sources}
                preferredMode={exercise.media_preferred_mode}
                variant="thumbnail"
              />
              <span className="exercise-catalog-item__copy">
                <strong>{exercise.title}</strong>
                <span>
                  {exercise.primary_muscle || 'Мышцы не указаны'} ·{' '}
                  {localizedEquipmentDisplayLabel(exercise.equipment_ids, exercise.equipment) ??
                    (exercise.required_equipment_ids?.length === 0
                      ? 'Без оборудования'
                      : 'Инвентарь не указан')}
                  {' · '}
                  {difficultyLabels[exercise.difficulty_level]}
                </span>
                {exercise.has_guide && !!exercise.media_video_sources?.length && (
                  <span>Видео с техникой</span>
                )}
                <span className="exercise-catalog-item__badges">
                  {isCardioMetric(exercise.metric_type) && <Badge>Время и дистанция</Badge>}
                  {exercise.is_custom && <Badge>Своё</Badge>}
                  {activeProfile && equipmentNeedsReview(exercise, activeProfile) && (
                    <Badge>Проверить оборудование</Badge>
                  )}
                </span>
              </span>
              <DisclosureIcon />
            </button>
            {canAssign && (
              <div className="exercise-catalog-item__actions">
                <button type="button" onClick={() => setAssignment(exercise)}>
                  В программу
                </button>
              </div>
            )}
            {exercise.is_custom && (
              <details className="exercise-catalog-item__danger">
                <summary className="yfc-disclosure-summary">
                  Другие действия
                  <DisclosureIcon />
                </summary>
                <button
                  className="btn-danger"
                  type="button"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Удалить упражнение?',
                        message: exercise.title,
                        confirmText: 'Удалить',
                      })
                    )
                      mutation.mutate({
                        path: `/api/v1/programs/exercises/${exercise.id}`,
                        method: 'DELETE',
                      });
                  }}
                >
                  Удалить упражнение
                </button>
              </details>
            )}
          </article>
        ))}
      </div>
      {visibleLimit < filtered.length && (
        <button
          type="button"
          className="secondary exercise-catalog__more"
          onClick={() => setVisibleLimit((value) => value + PAGE_SIZE)}
        >
          Показать ещё {Math.min(PAGE_SIZE, filtered.length - visibleLimit)}
        </button>
      )}
    </>
  );

  const availabilityControls = profileEnabled &&
    (profilesQuery.isError || Boolean(profilesQuery.data?.profiles?.length)) && (
      <div className="equipment-availability">
        <EquipmentProfileSelect />
        <EquipmentProfilesManager label="Управлять профилями" />
        {activeProfile && (
          <AvailabilityControl
            value={availability}
            onChange={(value) => {
              setAvailability(value);
              setVisibleLimit(PAGE_SIZE);
            }}
          />
        )}
      </div>
    );
  const availabilityNotice = activeProfile && (
    <p className="muted">
      Свои упражнения и упражнения с неизвестным оборудованием остаются в списке с пометкой
      «Проверить оборудование».
    </p>
  );
  const searchControls = (
    <div className="catalog-search__main">
      <div
        className={`exercise-catalog__search top-gap${search ? ' exercise-catalog__search--has-clear' : ''}`}
      >
        <label className="field">
          <span>Поиск по названию, мышцам и инвентарю</span>
          <Icon name="search" className="catalog-search__icon" size={20} />
          <input
            ref={searchInputRef}
            type="search"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setVisibleLimit(PAGE_SIZE);
            }}
            aria-label="Поиск"
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget
                  .closest('.exercise-catalog')
                  ?.querySelector<HTMLButtonElement>('.exercise-catalog-item__main')
                  ?.focus();
              }
            }}
            placeholder="Например, на грудь с гантелями"
          />
        </label>
        {search && (
          <button
            type="button"
            className="ui-icon-button exercise-catalog__search-clear"
            aria-label="Очистить поиск"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setSearch('');
              setVisibleLimit(PAGE_SIZE);
              searchInputRef.current?.focus({ preventScroll: true });
            }}
          >
            <CloseIcon />
          </button>
        )}
      </div>
      <div className="catalog-search__controls">
        {compactFilters && (
          <button
            type="button"
            className="secondary"
            aria-haspopup="dialog"
            onClick={() => setDraft(filters)}
          >
            <Icon name="settings" size={20} />
            Фильтры{applied.length ? ` · ${applied.length}` : ''}
          </button>
        )}
        {!search && (
          <button
            className="text-button"
            type="button"
            onClick={() => {
              setSearch('на грудь с гантелями');
              setVisibleLimit(PAGE_SIZE);
              searchInputRef.current?.focus();
            }}
          >
            На грудь с гантелями
          </button>
        )}
      </div>
    </div>
  );
  return (
    <>
      <Card className="exercise-catalog" collapsible={false}>
        <h1 className="catalog-search__title">Упражнения</h1>
        <div className="catalog-search">
          {searchControls}
          {!compactFilters && (
            <aside className="catalog-search__sidebar">
              <h2>Фильтры</h2>
              {filterControls}
              {availabilityControls}
              {availabilityNotice}
            </aside>
          )}
          <div className="catalog-search__results">
            {compactFilters && availabilityControls}
            {applied.length > 0 && (
              <div className="catalog-search__chips">
                {applied.map((key) => (
                  <button
                    type="button"
                    key={key}
                    className="secondary"
                    onClick={() => removeFilter(key)}
                    aria-label={`Снять ограничение «${filterLabels[key]}»`}
                  >
                    {filterLabels[key]}
                    <CloseIcon />
                  </button>
                ))}
              </div>
            )}
            <div className="catalog-search__summary">
              {resultCount}
              {(search || applied.length > 0) && (
                <button
                  type="button"
                  className="text-button"
                  aria-label="Сбросить фильтры"
                  onClick={() => {
                    setSearch('');
                    commitFilters(emptyFilters);
                    searchInputRef.current?.focus();
                  }}
                >
                  Сбросить всё
                </button>
              )}
            </div>
            {catalogResults}
            {compactFilters && availabilityNotice}
            {createExercisePanel}
          </div>
        </div>
        {draft && (
          <div className="modal" role="dialog" aria-modal="true" aria-label="Фильтры упражнений">
            <button
              className="modal__backdrop"
              type="button"
              aria-label="Закрыть фильтры"
              onClick={() => setDraft(null)}
            />
            <div
              ref={filterPanel}
              tabIndex={-1}
              className="modal__panel card stack catalog-filter-panel"
            >
              <h2>Фильтры</h2>
              {filterControls}
              <button
                type="button"
                className="primary"
                onClick={() => {
                  commitFilters(draft);
                  setDraft(null);
                }}
              >
                Показать результаты
              </button>
              <button type="button" className="secondary" onClick={() => setDraft(null)}>
                Отмена
              </button>
            </div>
          </div>
        )}
      </Card>
      {visibleGuide && (
        <ExerciseGuideDialog
          alongside={!canAssign}
          catalog={rows.data}
          navigation={navigation.current ? navigation : undefined}
          exerciseId={visibleGuide.id}
          exerciseTitle={visibleGuide.title}
          onClose={() => {
            navigation.close();
            if (initialExerciseSlug) setDismissedInitialGuide(initialExerciseSlug);
          }}
        />
      )}
      {assignment && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="assign-title">
          <button
            className="modal__backdrop"
            aria-label="Закрыть"
            onClick={() => setAssignment(null)}
          />
          <div
            className="modal__panel card assignment-modal"
            ref={assignmentPanelRef}
            tabIndex={-1}
          >
            <div className="section-head">
              <div>
                <span className="eyebrow">Изменение будущего плана</span>
                <h2 id="assign-title">{assignment.title}</h2>
              </div>
              <button
                className="secondary"
                aria-label="Закрыть назначение упражнения"
                onClick={() => setAssignment(null)}
              >
                <CloseIcon />
              </button>
            </div>
            {coachPrograms.isLoading ? (
              <LoadingState />
            ) : coachPrograms.error ? (
              <ErrorState
                message={(coachPrograms.error as Error).message}
                retry={() => void coachPrograms.refetch()}
              />
            ) : assignmentClients.length === 0 ? (
              <EmptyState
                title="Нет подходящих программ"
                text="Сначала создайте и назначьте клиенту программу с предстоящими тренировками."
              />
            ) : (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  assignmentMutation.mutate();
                }}
              >
                <div className="assignment-context">
                  <label className="field">
                    <span>Клиент</span>
                    <select
                      value={activeAssignmentClientId}
                      onChange={(event) => {
                        const nextClientId = Number(event.target.value);
                        setAssignmentClientId(nextClientId);
                        setAssignmentProgramId(
                          assignablePrograms.find((item) => item.client_id === nextClientId)?.id ??
                            0,
                        );
                        setAssignmentDay(1);
                      }}
                    >
                      {assignmentClients.map((client) => (
                        <option value={client.id} key={client.id}>
                          {client.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Активная программа</span>
                    <select
                      value={activeAssignmentProgramId}
                      onChange={(event) => {
                        setAssignmentProgramId(Number(event.target.value));
                        setAssignmentDay(1);
                      }}
                    >
                      {clientPrograms.map((program) => (
                        <option value={program.id} key={program.id}>
                          {program.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>День программы</span>
                    <select
                      value={assignmentDay}
                      disabled={assignmentScope === 'next_workout'}
                      onChange={(event) => setAssignmentDay(Number(event.target.value))}
                    >
                      {(activeAssignmentProgram?.schedule_weekdays ?? []).map((weekday, index) => (
                        <option value={index + 1} key={`${weekday}-${index}`}>
                          День {index + 1} ·{' '}
                          {weekdayLabels[weekday] ?? `день недели ${weekday + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {activeAssignmentClient && activeAssignmentProgram && (
                  <dl
                    className="assignment-modal__identifiers"
                    aria-label="Идентификаторы назначения"
                  >
                    <div>
                      <dt>Клиент</dt>
                      <dd>
                        {activeAssignmentClient.name} · ID #{activeAssignmentClient.id}
                        {activeAssignmentClient.username
                          ? ` · @${activeAssignmentClient.username}`
                          : ''}{' '}
                        · Telegram ID {activeAssignmentClient.telegramUserId}
                      </dd>
                    </div>
                    <div>
                      <dt>Программа</dt>
                      <dd>
                        {activeAssignmentProgram.title} · ID #{activeAssignmentProgram.id} · шаблон
                        #{activeAssignmentProgram.template_id}
                      </dd>
                    </div>
                  </dl>
                )}
                <label className="field">
                  <span>Когда применить</span>
                  <select
                    value={assignmentScope}
                    onChange={(event) => setAssignmentScope(event.target.value as AssignmentScope)}
                  >
                    <option value="next_workout">Только следующая тренировка</option>
                    <option value="current_block">Будущие тренировки активного блока</option>
                    <option value="future_program">По программе, начиная с даты</option>
                  </select>
                </label>
                {assignmentScope === 'future_program' && (
                  <label className="field">
                    <span>Начать с даты клиента</span>
                    <DateInput
                      required
                      value={assignmentEffectiveDate}
                      onChange={(event) => setAssignmentEffectiveDate(event.target.value)}
                    />
                  </label>
                )}
                {assignmentScope === 'current_block' && (
                  <div className="stack" role="status">
                    <p className="muted">
                      {activeProgramLifecycle.isLoading
                        ? 'Проверяем активный этап…'
                        : activeProgramLifecycle.error
                          ? 'Не удалось проверить активный этап. Повторите проверку.'
                          : activeProgramLifecycle.data?.current_block
                            ? `Изменение действует в блоке «${activeProgramLifecycle.data.current_block.title}».`
                            : 'У клиента нет активного тренировочного блока.'}
                    </p>
                    {activeProgramLifecycle.error && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => void activeProgramLifecycle.refetch()}
                      >
                        Повторить проверку
                      </button>
                    )}
                  </div>
                )}
                <p className="muted assignment-modal__hint">
                  Изменение попадёт только в программу этого клиента. Шаблон останется прежним;
                  начатые и завершённые тренировки не изменятся.
                </p>
                {assignment.metric_type === 'cardio' ? (
                  <div className="form-grid assignment-prescription">
                    <label className="field">
                      <span>Плановая длительность, мин</span>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="600"
                        required
                        value={assignmentDuration}
                        onChange={(event) => setAssignmentDuration(Number(event.target.value))}
                      />
                    </label>
                  </div>
                ) : (
                  <div className="form-grid assignment-prescription">
                    <label className="field">
                      <span>Рабочие подходы</span>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={assignmentSets}
                        onChange={(event) => setAssignmentSets(Number(event.target.value))}
                      />
                    </label>
                    <label className="field">
                      <span>Повторения</span>
                      <input
                        value={assignmentReps}
                        maxLength={32}
                        onChange={(event) => setAssignmentReps(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>Отдых, сек</span>
                      <input
                        type="number"
                        min="15"
                        max="600"
                        value={assignmentRest}
                        onChange={(event) => setAssignmentRest(Number(event.target.value))}
                      />
                    </label>
                  </div>
                )}
                <label className="field">
                  <span>Заметка клиенту (необязательно)</span>
                  <textarea
                    maxLength={2000}
                    value={assignmentNotes}
                    placeholder="Например: выполнять медленно, без рывков"
                    onChange={(event) => setAssignmentNotes(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Причина изменения</span>
                  <input
                    required
                    value={assignmentReason}
                    maxLength={500}
                    onChange={(event) => setAssignmentReason(event.target.value)}
                  />
                </label>
                <details className="compact-disclosure assignment-advanced">
                  <summary className="yfc-disclosure-summary">
                    <span>
                      <strong>Дополнительные настройки</strong>
                      <small>
                        {assignment.metric_type === 'cardio' ? 'Параметры правки' : 'Суперсет'}
                      </small>
                    </span>
                    <DisclosureIcon />
                  </summary>
                  <div className="assignment-advanced__body">
                    {assignment.metric_type !== 'cardio' && (
                      <div className="form-grid">
                        <label className="field">
                          <span>Номер суперсета</span>
                          <input
                            type="number"
                            min="1"
                            value={assignmentSupersetGroup}
                            placeholder="Не задан"
                            onChange={(event) =>
                              setAssignmentSupersetGroup(
                                event.target.value ? Number(event.target.value) : '',
                              )
                            }
                          />
                        </label>
                        <label className="field">
                          <span>Порядок в паре</span>
                          <select
                            value={assignmentSupersetOrder}
                            disabled={!assignmentSupersetGroup}
                            onChange={(event) =>
                              setAssignmentSupersetOrder(Number(event.target.value) as 1 | 2)
                            }
                          >
                            <option value="1">Первое</option>
                            <option value="2">Второе</option>
                          </select>
                        </label>
                      </div>
                    )}
                    {assignment.metric_type !== 'cardio' && (
                      <small className="muted">
                        Суперсет — два упражнения подряд. Используйте номер уже существующей пары.
                      </small>
                    )}
                  </div>
                </details>
                <button
                  disabled={
                    assignmentMutation.isPending ||
                    !activeAssignmentProgramId ||
                    (assignmentScope === 'future_program' && !assignmentEffectiveDate) ||
                    (assignmentScope === 'current_block' &&
                      (activeProgramLifecycle.isLoading ||
                        !activeProgramLifecycle.data?.current_block))
                  }
                >
                  {assignmentMutation.isPending ? 'Сохраняем…' : 'Сохранить правку программы'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
