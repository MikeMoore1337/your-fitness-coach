import { useClientAccess } from './useClientAccess';
import { CoachWeeklyWork } from '../../features/workouts/WeeklyWork';
import { CoachPractice } from '../../features/coach/CoachPractice';
import { CoachGroups, type ProgramTargets } from '../../features/coach/CoachGroups';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppNavigationIcon } from '../../app/AppNavigationIcon';
import { AppShell, TRAINER_DESTINATIONS, type DemoAppShellConfig } from '../../app/AppShell';
import '../../styles/react.css';
import '../../styles/design-v2.css';
import '../../features/coach/coach-os.css';
import '../../features/coach/coach-day.css';
import { useAuth } from '../../app/AuthProvider';
import { ClientAnalytics } from '../../features/coach/ClientAnalytics';
import type { InboxPosition } from '../../features/coach/CoachInbox';
import { CoachToday } from '../../features/coach/CoachToday';
import {
  CoachClientOperationsCard,
  CoachOperationDetail,
  CoachOperationsPanel,
} from '../../features/coach/CoachOperationsPanel';
import { CoachToolsHub, type CoachTool } from '../../features/coach/CoachToolsHub';
import { CoachRosterAnalytics } from '../../features/coach/CoachRosterAnalytics';
import { CoachClientTimeline } from '../../features/coach/CoachClientTimeline';
import '../../features/coach/coach-focus.css';
import { CoachReportHandoffEntry } from '../../features/coach/CoachReportHandoffEntry';
import { TrainerModeSwitch } from '../../features/trainer/TrainerModeSwitch';
import { api } from '../../shared/api/client';
import type {
  ApiSchemas,
  Client,
  CoachAssignedProgram,
  InviteLink,
  CoachInbox,
  TrainerClientProgressList,
  TrainerClientProgressSummary,
} from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { Icon } from '../../shared/ui/Icon';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Badge,
  Button,
  Card,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  LoadingState,
  SegmentedControl,
} from '../../shared/ui/common';
import {
  coachPathForTab,
  coachTabFromSearch,
  Redirect,
  useNavigation,
  type CoachTab,
} from '../../shared/navigation/router';
import { LIVE_DATA_REFETCH_INTERVAL_MS } from '../../shared/sync';
import {
  coachDestination,
  operationDestination,
  coachCheckInPath,
  type CoachDestination,
} from '../../features/coach/coachDestination';
import { coachClientProfileDraftStorageKey } from '../../shared/userScopedStorage';
import { handleTabKeyDown } from '../../shared/ui/tabs';
import { DateInput } from '../../shared/ui/PickerInput';
import {
  productEventSurface,
  trackGrowthEvent,
  trackProductEvent,
  type CoachQuickActionKind,
} from '../../shared/analytics/productEvents';
import { useTelegramOverlayBackButton } from '../../shared/telegram/useTelegramOverlayBackButton';
import { useRuntime, useRuntimeCapabilities } from '../../shared/runtime/runtime';
import {
  decimalDraftFromValue,
  hasDecimalScale,
  isCompleteDecimalDraft,
  parseDecimalDraft,
} from '../../shared/numeric/decimalDraft';
import {
  BodyPriorityPicker,
  isBodyPriorityComplete,
} from '../../features/profile/BodyPriorityPicker';
import {
  TrainingPreferencesFields,
  trainingPreferencesDraft,
  trainingPreferencesValidationError,
  useRevisionedDraft,
  type TrainingPreferencesDraft,
} from '../../features/profile/TrainingPreferencesForm';
import {
  activityLabel,
  canAssignProgram,
  clientDisplayName,
  clientProgramLabel,
  filterCoachClients,
  needsCoachAttention,
  type CoachClientFilter,
} from '../../features/coach/coachWorkspace';
import { CoachZeroState, CoachInviteCard } from './CoachInvitations';

const ProgramBuilder = lazy(() =>
  import('../../features/programs/ProgramBuilder').then((m) => ({ default: m.ProgramBuilder })),
);
const AssignedProgramDetails = lazy(() =>
  import('../../features/programs/AssignedProgramDetails').then((m) => ({
    default: m.AssignedProgramDetails,
  })),
);
const ExerciseCatalog = lazy(() =>
  import('../../features/exercises/ExerciseCatalog').then((m) => ({ default: m.ExerciseCatalog })),
);
const CoachWorkflowTemplates = lazy(() =>
  import('../../features/coach/CoachWorkflowTemplates').then((m) => ({
    default: m.CoachWorkflowTemplates,
  })),
);
const CoachCheckInReviews = lazy(() =>
  import('../../features/coach/CoachCheckInReviews').then((m) => ({
    default: m.CoachCheckInReviews,
  })),
);
const CoachCheckInTemplates = lazy(() =>
  import('../../features/coach/CoachCheckInTemplates').then((m) => ({
    default: m.CoachCheckInTemplates,
  })),
);
const CoachProgramOperations = lazy(() =>
  import('../../features/coach/CoachProgramOperations').then((m) => ({
    default: m.CoachProgramOperations,
  })),
);
const CoachReviewWorkspace = lazy(() =>
  import('../../features/coach/CoachReviewWorkspace').then((m) => ({
    default: m.CoachReviewWorkspace,
  })),
);
const Diary = lazy(() => import('../../features/diary/Diary').then((m) => ({ default: m.Diary })));
const NutritionForm = lazy(() =>
  import('../../features/nutrition/NutritionForm').then((m) => ({ default: m.NutritionForm })),
);
const TrainerNutritionProposals = lazy(() =>
  import('../../features/nutrition/CoachNutritionProposals').then((m) => ({
    default: m.TrainerNutritionProposals,
  })),
);
const NutritionPeriodReport = lazy(() =>
  import('../../features/workouts/NutritionReport').then((m) => ({
    default: m.NutritionPeriodReport,
  })),
);

async function loadCoachClientSummaries(): Promise<TrainerClientProgressList> {
  const limit = 100;
  const firstPage = await api<TrainerClientProgressList>(
    `/api/v1/coach/client-summaries?period_days=30&limit=${limit}&offset=0`,
  );
  const items = [...firstPage.items];
  while (items.length < firstPage.total) {
    const page = await api<TrainerClientProgressList>(
      `/api/v1/coach/client-summaries?period_days=30&limit=${limit}&offset=${items.length}`,
    );
    if (!page.items.length) break;
    items.push(...page.items);
  }
  return { ...firstPage, items };
}

type ClientProfileDraft = Omit<
  Pick<
    Client,
    | 'full_name'
    | 'birth_date'
    | 'goal'
    | 'level'
    | 'height_cm'
    | 'weight_kg'
    | 'workouts_per_week'
    | 'cardio_trainings_per_week'
    | 'resting_heart_rate'
    | 'body_priority'
  >,
  'height_cm' | 'weight_kg'
> & { height_cm: string; weight_kg: string; training_preferences: TrainingPreferencesDraft };

function clientProfileDraft(client: Client): ClientProfileDraft {
  return {
    full_name: client.full_name,
    birth_date: client.birth_date,
    goal: client.goal,
    level: client.level,
    height_cm: decimalDraftFromValue(client.height_cm),
    weight_kg: decimalDraftFromValue(client.weight_kg),
    workouts_per_week: client.workouts_per_week,
    cardio_trainings_per_week: client.cardio_trainings_per_week,
    resting_heart_rate: client.resting_heart_rate,
    body_priority: client.body_priority,
    training_preferences: trainingPreferencesDraft(client.training_preferences),
  };
}

function clientProfilePayload(form: ClientProfileDraft) {
  const decimalValue = (value: string): number | null => {
    if (!value.trim()) return null;
    if (!isCompleteDecimalDraft(value) || !hasDecimalScale(value, 2)) return Number.NaN;
    return parseDecimalDraft(value) ?? Number.NaN;
  };
  return {
    ...form,
    height_cm: decimalValue(form.height_cm),
    weight_kg: decimalValue(form.weight_kg),
  };
}

function clientProfileKey(client: Client): string {
  return JSON.stringify([
    client.id,
    client.full_name,
    client.birth_date,
    client.goal,
    client.level,
    client.height_cm,
    client.weight_kg,
    client.workouts_per_week,
    client.cardio_trainings_per_week,
    client.resting_heart_rate,
    client.body_priority,
    client.training_preferences,
  ]);
}

// The destination is a native disclosure. Opening it also mounts its lazy body.
function revealClientSection(id: string) {
  const section = document.getElementById(id);
  if (!(section instanceof HTMLDetailsElement)) return;
  const reveal = () => {
    if (!section.isConnected || !section.open) return;
    // A keyboard user may already be inside the destination before this frame.
    if (section.contains(document.activeElement) && !document.activeElement?.matches('summary'))
      return;
    section.querySelector('summary')?.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  if (section.open) return reveal();
  // The profile is at the end of the page. Wait for onToggle to mount its contents
  // before scrolling, otherwise the browser clamps the offset to the old page height.
  section.addEventListener('toggle', () => requestAnimationFrame(reveal), { once: true });
  section.open = true;
}

function ClientInitials({ client }: { client: Client }) {
  return (
    <span aria-hidden="true" className="client-initials">
      {clientDisplayName(client)
        .trim()
        .replace(/^@/, '')
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join('')
        .toUpperCase()}
    </span>
  );
}
function ClientDataSection({
  id,
  title,
  icon,
  description,
  children,
  open = false,
}: {
  id?: string;
  icon?: import('../../shared/ui/Icon').IconName;
  title: string;
  description: string;
  children: ReactNode;
  open?: boolean;
}) {
  const [expanded, setExpanded] = useState(open);
  return (
    <details
      name={id ? 'client-section' : undefined}
      className="coach-data-disclosure"
      id={id}
      open={expanded}
      onToggle={(event) => {
        const panel = event.currentTarget;
        setExpanded(panel.open);
        if (id && panel.open && panel.querySelector('summary') === document.activeElement)
          panel.scrollIntoView({ block: 'start', behavior: 'instant' });
      }}
    >
      <summary className="yfc-disclosure-summary">
        {icon && <Icon name={icon} size={20} />}
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <DisclosureIcon />
      </summary>
      {expanded && (
        <div className="coach-data-disclosure__body">
          <Suspense fallback={<LoadingState />}>{children}</Suspense>
        </div>
      )}
    </details>
  );
}

function ClientProfileEditor({ client, readOnly = false }: { client: Client; readOnly?: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const serverDraft = useMemo(() => clientProfileDraft(client), [client]);
  const [form, setForm, clearDraft] = useRevisionedDraft<ClientProfileDraft>(
    coachClientProfileDraftStorageKey(client.id),
    client.training_preferences?.updated_at ?? null,
    serverDraft,
  );
  const normalizedForm = clientProfilePayload(form);
  const validBirthDate = /^\d{4}-\d{2}-\d{2}$/.test(form.birth_date ?? '');
  const validRestingHeartRate =
    form.resting_heart_rate == null ||
    (form.resting_heart_rate >= 30 && form.resting_heart_rate <= 120);
  const heartRatePreview = useQuery({
    queryKey: [
      'heart-rate-preview',
      form.birth_date,
      form.resting_heart_rate,
      form.goal,
      'coach-client',
      client.id,
    ],
    queryFn: () =>
      api<ApiSchemas['HeartRatePreviewResponse']>('/api/v1/me/profile/heart-rates/preview', {
        method: 'POST',
        body: {
          birth_date: form.birth_date,
          resting_heart_rate: form.resting_heart_rate,
          goal: form.goal || null,
        },
      }),
    enabled: !readOnly && validBirthDate && validRestingHeartRate,
    retry: false,
  });
  const heartRate = heartRatePreview.data;
  const mutation = useMutation({
    mutationFn: () =>
      api<Client>(`/api/v1/coach/clients/${client.id}/profile`, {
        method: 'PATCH',
        body: {
          full_name: normalizedForm.full_name,
          birth_date: normalizedForm.birth_date ?? null,
          goal: normalizedForm.goal || null,
          level: normalizedForm.level || null,
          height_cm: normalizedForm.height_cm,
          weight_kg: normalizedForm.weight_kg,
          workouts_per_week: normalizedForm.workouts_per_week ?? null,
          cardio_trainings_per_week: normalizedForm.cardio_trainings_per_week ?? null,
          resting_heart_rate: normalizedForm.resting_heart_rate ?? null,
          body_priority: normalizedForm.body_priority ?? null,
          training_preferences: form.training_preferences,
        },
      }),
    onSuccess: async (updatedClient) => {
      clearDraft(clientProfileDraft(updatedClient));
      queryClient.setQueryData<Client[]>(queryKeys.trainer.clients, (clients) =>
        clients?.map((item) => (item.id === updatedClient.id ? updatedClient : item)),
      );
      await queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients });
      toast('Профиль клиента сохранён');
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });
  const numberValue = (value: string) => (value === '' ? null : Number(value));
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        const invalidDecimal =
          (form.height_cm.trim() &&
            (!Number.isFinite(normalizedForm.height_cm) ||
              normalizedForm.height_cm! < 100 ||
              normalizedForm.height_cm! > 250)) ||
          (form.weight_kg.trim() &&
            (!Number.isFinite(normalizedForm.weight_kg) ||
              normalizedForm.weight_kg! < 20 ||
              normalizedForm.weight_kg! > 350));
        if (invalidDecimal) {
          toast('Укажите рост от 100 до 250 см и вес от 20 до 350 кг.', 'error');
          return;
        }
        if (!isBodyPriorityComplete(form.body_priority)) {
          toast('Выберите хотя бы одну приоритетную мышечную группу', 'error');
          return;
        }
        const trainingError = trainingPreferencesValidationError(form.training_preferences);
        if (trainingError) {
          toast(trainingError, 'error');
          return;
        }
        mutation.mutate();
      }}
    >
      {readOnly && (
        <p className="muted demo-capability-notice" role="status">
          Изменение профиля клиента доступно после входа в рабочий кабинет.
        </p>
      )}
      <fieldset className="demo-capability-fieldset" disabled={readOnly}>
        <div className="form-grid profile-form-grid">
          <label className="field">
            <span>Имя у тренера</span>
            <input
              value={form.full_name || ''}
              maxLength={128}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
            />
            <small className="field-hint">Это имя видите только вы.</small>
          </label>
          <label className="field">
            <span>Дата рождения</span>
            <DateInput
              controlClassName="coach-client-birth-date-control"
              value={form.birth_date ?? ''}
              onChange={(event) => setForm({ ...form, birth_date: event.target.value || null })}
            />
          </label>
          <label className="field">
            <span>Цель</span>
            <select
              value={form.goal || ''}
              required
              onChange={(e) => setForm({ ...form, goal: e.target.value })}
            >
              <option value="" disabled>
                Выберите цель
              </option>
              <option value="fat_loss">Похудение</option>
              <option value="muscle_gain">Набор мышц</option>
              <option value="maintenance">Поддержание</option>
              <option value="recomposition">Рекомпозиция</option>
            </select>
          </label>
          <label className="field">
            <span>Уровень</span>
            <select
              value={form.level || ''}
              required
              onChange={(e) => setForm({ ...form, level: e.target.value })}
            >
              <option value="" disabled>
                Выберите уровень
              </option>
              <option value="beginner">Начальный</option>
              <option value="intermediate">Средний</option>
              <option value="advanced">Продвинутый</option>
            </select>
          </label>
          <label className="field">
            <span>Рост, см</span>
            <input
              inputMode="decimal"
              type="text"
              min="100"
              max="250"
              step="0.01"
              value={form.height_cm}
              onChange={(e) => setForm({ ...form, height_cm: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Вес, кг</span>
            <input
              inputMode="decimal"
              type="text"
              min="20"
              max="350"
              step="0.01"
              value={form.weight_kg}
              onChange={(e) => setForm({ ...form, weight_kg: e.target.value })}
            />
          </label>
          <label className="field">
            <span>Силовых в неделю</span>
            <input
              type="number"
              min="0"
              max="14"
              value={form.workouts_per_week ?? ''}
              onChange={(e) => setForm({ ...form, workouts_per_week: numberValue(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Кардио в неделю</span>
            <input
              type="number"
              min="0"
              max="14"
              value={form.cardio_trainings_per_week ?? ''}
              onChange={(e) =>
                setForm({ ...form, cardio_trainings_per_week: numberValue(e.target.value) })
              }
            />
          </label>
          <label className="field">
            <span>Средний пульс в покое, уд/мин</span>
            <input
              type="number"
              min="30"
              max="120"
              step="1"
              value={form.resting_heart_rate ?? ''}
              onChange={(e) =>
                setForm({ ...form, resting_heart_rate: numberValue(e.target.value) })
              }
            />
          </label>
        </div>
        <BodyPriorityPicker
          value={form.body_priority}
          onChange={(body_priority) => setForm({ ...form, body_priority })}
        />
        <ClientDataSection
          title="Тренировочные предпочтения"
          description="Длительность, расписание, места, инвентарь и упражнения"
        >
          <TrainingPreferencesFields
            value={form.training_preferences}
            ownerUserId={client.id}
            onChange={(training_preferences) => setForm({ ...form, training_preferences })}
          />
        </ClientDataSection>
        {heartRate && (
          <div className="auth-notice stack">
            <strong>Пульсовые зоны · максимум {heartRate.estimated_max_heart_rate} уд/мин</strong>
            {heartRate.recommended_cardio_range && (
              <span>
                Рекомендация для кардио: {heartRate.recommended_cardio_range.min_bpm}–
                {heartRate.recommended_cardio_range.max_bpm} уд/мин
              </span>
            )}
            <div className="toolbar wrap">
              {heartRate.heart_rate_zones.map((zone) => (
                <Badge key={zone.zone}>
                  Z{zone.zone}: {zone.min_bpm}–{zone.max_bpm}
                </Badge>
              ))}
            </div>
          </div>
        )}
        <button type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Сохраняем…' : 'Сохранить профиль'}
        </button>
      </fieldset>
    </form>
  );
}

function formatCoachDate(value: string | null | undefined): string {
  if (!value) return 'Нет данных';
  return new Date(`${value}T12:00:00`).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
  });
}

function coachGoalLabel(goal: string | null | undefined): string {
  return (
    {
      fat_loss: 'Похудение',
      muscle_gain: 'Набор мышц',
      maintenance: 'Поддержание формы',
      recomposition: 'Рекомпозиция',
    }[goal ?? ''] ?? 'Цель пока не указана'
  );
}

function operationalStatusLabel(status: Client['operational_status']): string {
  return { active: 'В работе', paused: 'Пауза', archived: 'Архив' }[status];
}

const coachToolValues: readonly CoachTool[] = [
  'reviews',
  'templates',
  'workflows',
  'analytics',
  'schedule',
  'tasks',
  'finance',
  'invitations',
  'catalog',
];
const workflowsTool: CoachTool = 'workflows';

function coachToolFromSearch(value: string | null): CoachTool | null {
  return value && coachToolValues.includes(value as CoachTool) ? (value as CoachTool) : null;
}

function recordCoachUsefulAction(
  startedAt: { current: number | null },
  tracked: { current: boolean },
): void {
  if (tracked.current) return;
  tracked.current = true;
  const elapsed = performance.now() - (startedAt.current ?? performance.now());
  const latency_bucket =
    elapsed < 10_000
      ? ('under_10s' as const)
      : elapsed < 30_000
        ? ('10_30s' as const)
        : elapsed < 60_000
          ? ('30_60s' as const)
          : ('over_60s' as const);
  trackProductEvent({
    name: 'coach_time_to_first_useful_action',
    surface: productEventSurface(),
    latency_bucket,
  });
}

function adherenceText(summary?: TrainerClientProgressSummary): string {
  const workouts = summary?.adherence.workouts;
  if (!workouts || workouts.status !== 'available' || workouts.percent == null) {
    return 'Пока мало данных о выполнении плана';
  }
  return `За 30 дней завершено тренировок по плану — ${workouts.achieved} из ${workouts.evaluated} · ${Math.round(workouts.percent)}%`;
}

function ClientSummaryFacts({ summary }: { summary?: TrainerClientProgressSummary }) {
  if (!summary) {
    return <p className="muted">Сводка ещё загружается или данных за период пока нет.</p>;
  }
  const workoutAdherence = summary.adherence.workouts;
  const latestMeasurement = summary.body.latest_measurement;
  const customMeasurement = latestMeasurement?.custom_measurements?.find(
    (measurement) => !measurement.archived,
  );
  return (
    <div className="coach-client-facts">
      <div>
        <span>Последняя тренировка</span>
        <strong>{formatCoachDate(summary.training.last_completed_workout_on)}</strong>
        <small>{activityLabel(summary.training.last_completed_workout_on)}</small>
      </div>
      <div>
        <span>Тренировки по плану за 30 дней</span>
        <strong>
          {workoutAdherence.status === 'available' && workoutAdherence.percent != null
            ? `${Math.round(workoutAdherence.percent)}%`
            : 'Недостаточно данных'}
        </strong>
        <small>
          {workoutAdherence.status === 'available'
            ? `${workoutAdherence.achieved} из ${workoutAdherence.evaluated} тренировок`
            : 'Появится после выполненных тренировок'}
        </small>
      </div>
      <div>
        <span>Новые результаты</span>
        <strong>{summary.training.new_personal_records}</strong>
        <small>личных рекордов за 30 дней</small>
      </div>
      <div>
        <span>Последний замер</span>
        <strong>{formatCoachDate(latestMeasurement?.measured_on)}</strong>
        <small>
          {latestMeasurement?.weight_kg != null
            ? `${latestMeasurement.weight_kg} кг`
            : 'Вес не указан'}
          {customMeasurement
            ? ` · ${customMeasurement.label}: ${customMeasurement.value} ${customMeasurement.unit}`
            : ''}
        </small>
      </div>
    </div>
  );
}

function ClientLabelsEditor({ client }: { client: Client }) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const [draft, setDraft] = useState((client.labels ?? []).join(', '));
  const mutation = useMutation({
    mutationFn: () => {
      const labels = Array.from(
        new Map(
          draft
            .split(/[;,\n]/)
            .map((label) => label.trim())
            .filter(Boolean)
            .map((label) => [label.toLocaleLowerCase('ru-RU'), label] as const),
        ).values(),
      );
      return api<{ client_id: number; labels: string[] }>(
        `/api/v1/coach/clients/${client.id}/labels`,
        { method: 'PATCH', body: { labels } },
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients });
      toast('Организационные группы сохранены');
    },
    onError: (error) =>
      toast(error instanceof Error ? error.message : 'Не удалось сохранить группы', 'error'),
  });
  return (
    <section className="coach-client-labels" aria-labelledby="coach-client-labels-title">
      <div>
        <span className="eyebrow">Организация списка</span>
        <h3 id="coach-client-labels-title">Группы клиента</h3>
        <p className="muted">
          Только для рабочего порядка и фильтрации, не медицинская классификация.
        </p>
      </div>
      {(client.labels ?? []).length > 0 && (
        <div className="coach-client-labels__list" aria-label="Назначенные группы">
          {(client.labels ?? []).map((label) => (
            <Badge key={label} tone="neutral">
              {label}
            </Badge>
          ))}
        </div>
      )}
      <label className="field">
        <span>Метки через запятую</span>
        <input
          aria-label="Метки через запятую"
          maxLength={500}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Например: утро, онлайн"
          value={draft}
        />
      </label>
      <Button
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
        type="button"
        variant="secondary"
      >
        {mutation.isPending ? 'Сохраняем…' : 'Сохранить группы'}
      </Button>
    </section>
  );
}

function ProgramAssignmentDisclosure({ client }: { client: Client }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="coach-program-assignment"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="yfc-disclosure-summary">
        <span>
          <strong>Назначить новую программу</strong>
          <small>Открыть общий конструктор программ для этого клиента</small>
        </span>
        <DisclosureIcon />
      </summary>
      {expanded && (
        <div className="coach-program-assignment__body">
          <ProgramBuilder
            targetClientId={client.id}
            targetTelegramId={client.telegram_user_id}
            targetName={client.full_name || client.username}
          />
        </div>
      )}
    </details>
  );
}

function CoachClientDetail({
  client,
  nutritionAllowed,
  revalidate,
  destination,
  fromInbox,
  onBack,
  onOpenCatalog,
  onOverview,
  onFocusWorkout,
  onFocusCheckIn,
  onQuickAction,
  programs,
  summary,
}: {
  client: Client;
  nutritionAllowed: boolean;
  revalidate: (scope?: 'nutrition') => void;
  destination: CoachDestination | null;
  fromInbox: boolean;
  onBack: () => void;
  onOpenCatalog: () => void;
  onOverview: () => void;
  onFocusWorkout: (workoutId: number) => void;
  onFocusCheckIn: (checkInId: number) => void;
  onQuickAction: (kind: CoachQuickActionKind) => void;
  programs: CoachAssignedProgram[];
  summary?: TrainerClientProgressSummary;
}) {
  const capabilities = useRuntimeCapabilities();
  const isDemo = useRuntime().kind === 'demo';
  const { user: coach } = useAuth();
  const focusedWorkoutId = destination?.workoutId ?? null;
  const focusedProgramId = destination?.programId ?? null;
  const [nutritionDenied, setNutritionDenied] = useState(false);
  // Keep the denial until the server has observed the change or this client unmounts.
  if (!nutritionAllowed && nutritionDenied) setNutritionDenied(false);
  const nutrition = nutritionAllowed && !nutritionDenied;
  const queue = useQuery({
    queryKey: queryKeys.trainer.inbox,
    queryFn: ({ signal }) => api<CoachInbox>('/api/v1/coach/inbox?limit=50', { signal }),
    select: (data) =>
      nutrition
        ? data
        : {
            ...data,
            pending_by_client: [],
            items: data.items?.filter((item) => item.action !== 'review_check_in'),
          },
    enabled: !isDemo && destination?.section === 'client',
    retry: false,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  const ready = !queue.isError && queue.isFetchedAfterMount && !queue.isFetching;
  const pending = ready
    ? queue.data?.pending_by_client?.find((row) => row.client_id === client.id)
    : undefined;
  const action =
    ready && !queue.data?.pending_by_client
      ? queue.data?.items?.find(
          (i) =>
            i.action === 'review_check_in' &&
            i.source_kind === 'weekly_check_in' &&
            i.client.id === client.id &&
            i.source_id,
        )
      : undefined;
  const checkInId = pending?.check_in_id ?? action?.source_id;
  const week = pending?.week_start ?? action?.evidence?.find((e) => e.label === 'Неделя')?.value;
  const feedback =
    !queue.isError &&
    queue.data?.items?.find(
      (i) =>
        i.client.id === client.id && i.key.startsWith('attention:workout_feedback:') && i.source_id,
    );
  const history = useQuery({
    queryKey: queryKeys.trainer.clientCheckIns(client.id!),
    queryFn: ({ signal }) =>
      api<ApiSchemas['CoachCheckInEvents']>(
        '/api/v1/coach/clients/' + client.id + '/weekly-check-ins/events?limit=12',
        { signal },
      ),
    enabled: nutrition && !!destination?.checkInId && !isDemo,
    refetchOnMount: 'always',
    retry: false,
  });
  const focusedReviewWorkspace = destination?.section === 'review';
  const section = destination?.section;
  useEffect(() => {
    if (isDemo || !section || section === 'client' || section === 'workout') return;
    const id = section === 'review' ? 'review-workspace' : section;
    const frame = requestAnimationFrame(() => revealClientSection('coach-client-' + id));
    return () => cancelAnimationFrame(frame);
  }, [section, isDemo]);
  // Focus the new card before the next keyboard action can target one of its sections.
  useLayoutEffect(() => {
    if (section !== 'client') return;
    const heading = document.getElementById('coach-client-detail-title');
    heading?.focus({ preventScroll: true });
    if (!window.matchMedia('(min-width: 1024px)').matches)
      heading?.closest('article')?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [section]);
  const [nutritionFocused, setNutritionFocused] = useState(false);
  const [nutritionEditing, setNutritionEditing] = useState(false);
  const nutritionTitle = useRef<HTMLHeadingElement>(null);
  const nutritionTrigger = useRef<HTMLAnchorElement>(null);
  const denyNutrition = useCallback(() => {
    setNutritionDenied(true);
    revalidate('nutrition');
  }, [revalidate]);
  const closeNutrition = useCallback(() => {
    setNutritionFocused(false);
    requestAnimationFrame(() => nutritionTrigger.current?.focus());
  }, [setNutritionFocused]);
  useTelegramOverlayBackButton(nutritionFocused, closeNutrition);
  useEffect(() => {
    if (nutritionFocused) nutritionTitle.current?.focus();
  }, [nutritionFocused]);
  if (client.id == null) return null;
  const activeProgram = programs.find((program) => program.is_active);
  if (nutritionFocused) {
    return (
      <article className="coach-nutrition-workspace">
        <Button type="button" variant="secondary" onClick={closeNutrition}>
          К клиенту
        </Button>
        <header>
          <h1 ref={nutritionTitle} tabIndex={-1}>
            Питание · {clientDisplayName(client)}
          </h1>
          <p>Отчёт, план и предложения в одном месте</p>
        </header>
        {!nutrition || (summary && !summary.nutrition.visible) ? (
          <EmptyState
            title="Доступ к питанию закрыт"
            text="Связь или разрешение изменились. Обратитесь к клиенту, чтобы уточнить доступ."
          />
        ) : (
          <>
            {!nutritionEditing && (
              <NutritionPeriodReport
                canExport={capabilities.canExport}
                clientId={client.id}
                compact
                onAccessDenied={denyNutrition}
              />
            )}
            {client.status === 'active' && capabilities.canMutateProfile && (
              <TrainerNutritionProposals
                clientId={client.id}
                timeZone={client.timezone}
                onEditingChange={setNutritionEditing}
                onAccessDenied={denyNutrition}
              />
            )}
            {!nutritionEditing && (
              <NutritionForm
                clientId={client.id}
                targetTelegramId={client.telegram_user_id}
                initial={client.kbju}
                timeZone={client.timezone}
                readOnly
              />
            )}
          </>
        )}
      </article>
    );
  }
  return (
    <article className="coach-client-detail" aria-labelledby="coach-client-detail-title">
      <header className="coach-client-detail__header">
        <div className="client-route">
          <button className="coach-client-detail__back secondary" onClick={onBack} type="button">
            <Icon name="arrow-left" size={16} />
            {fromInbox ? 'К событиям' : 'К списку клиентов'}
          </button>
          {section !== 'client' && (
            <button className="text-button" type="button" onClick={onOverview}>
              К обзору
            </button>
          )}
        </div>
        <div className="coach-client-detail__identity">
          <ClientInitials client={client} />
          <div>
            <h2 tabIndex={-1} id="coach-client-detail-title">
              {clientDisplayName(client)}
            </h2>
            <p>
              {client.username ? '@' + client.username : 'Клиент №' + client.id} ·{' '}
              {client.labels?.join(', ') || operationalStatusLabel(client.operational_status)}
            </p>
          </div>
        </div>
      </header>
      {section === 'client' && !isDemo && client.id && (
        <CoachWeeklyWork
          clientId={client.id}
          onOpen={onFocusWorkout}
          adherence={summary?.adherence.workouts}
        />
      )}
      <section className="coach-client-overview" aria-label="Контекст клиента">
        {queue.isError && section === 'client' && (
          <ErrorState
            message="Не удалось загрузить очередь анкет."
            retry={() => void queue.refetch()}
          />
        )}
        {checkInId && section === 'client' && (
          <div>
            <span>
              {pending && pending.count > 1
                ? `Анкет к проверке: ${pending.count}`
                : 'Анкета к проверке'}
              <br />
              <strong>{week ? 'Неделя с ' + formatCoachDate(week) : 'Отчёт за неделю'}</strong>
            </span>
            <Button onClick={() => onFocusCheckIn(checkInId)}>Проверить</Button>
          </div>
        )}
        {feedback && feedback.source_id && (
          <div>
            <strong>Отклик о тренировке</strong>
            <Button variant="secondary" onClick={() => onFocusWorkout(feedback.source_id!)}>
              Ответить
            </Button>
          </div>
        )}
        <div>
          <span>Программа</span>
          <strong>{clientProgramLabel(client)}</strong>
        </div>
        <div>
          <span>Последняя тренировка</span>
          <strong>
            {summary?.training.last_completed_workout_on
              ? formatCoachDate(summary.training.last_completed_workout_on)
              : 'Нет данных'}
          </strong>
        </div>
        {summary?.training.next_workout && client.program_status !== 'none' && (
          <div>
            <span>Следующая тренировка</span>
            <strong>
              {formatCoachDate(summary.training.next_workout.scheduled_date)} ·{' '}
              {summary.training.next_workout.title}
            </strong>
          </div>
        )}
      </section>

      <ClientDataSection
        id="coach-client-review-workspace"
        icon="checklist"
        title={destination?.checkInId ? 'Недельный отчёт' : 'Недельные отчёты'}
        description="Итоги, факты, изменения и ручные действия тренера"
        open={focusedReviewWorkspace}
      >
        {nutrition &&
          destination?.checkInId &&
          history.isFetchedAfterMount &&
          !history.error &&
          history.data?.items?.some(
            (x) =>
              x.status === 'completed' && x.user_id === client.id && x.id === destination.checkInId,
          ) && (
            <select
              className="ui-select"
              aria-label="Неделя отчёта"
              value={destination.checkInId}
              onChange={(e) => onFocusCheckIn(Number(e.target.value))}
            >
              {history.data.items
                .filter((x) => x.status === 'completed' && x.user_id === client.id)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {formatCoachDate(x.week_start)} — {formatCoachDate(x.week_end)}
                  </option>
                ))}
            </select>
          )}
        {nutrition ? (
          <CoachReviewWorkspace
            clientId={client.id}
            checkInId={destination?.checkInId}
            timezone={coach?.profile?.timezone}
          />
        ) : (
          <EmptyState
            title={destination?.checkInId ? 'Анкета недоступна.' : 'Нет доступа к недельным итогам'}
          />
        )}
      </ClientDataSection>

      <ClientDataSection
        id="coach-client-timeline"
        icon="calendar"
        title="Тренировки и события"
        description="Тренировки, недельные итоги и замеры в одной хронологии"
        open={destination?.section === 'timeline'}
      >
        <CoachClientTimeline
          nutrition={nutrition}
          onAccessDenied={revalidate}
          clientId={client.id}
          enabled
          onOpenWorkout={onFocusWorkout}
          onOpenCheckIn={onFocusCheckIn}
          onOpenProgress={() => {
            onQuickAction('progress');
            revealClientSection('coach-client-progress');
          }}
        />
      </ClientDataSection>

      <ClientDataSection
        id="coach-client-program"
        icon="nav-plan"
        title="Программа тренировок"
        description="Текущий план, ближайшая тренировка и новое назначение"
        open={destination?.section === 'program'}
      >
        <div className="coach-client-programs">
          <div className="coach-client-programs__head">
            <div>
              <strong>{clientProgramLabel(client)}</strong>
              <span>
                {!summary
                  ? 'Нет данных о ближайшей тренировке'
                  : client.program_status !== 'none' && summary.training.next_workout
                    ? `Следующая тренировка ${formatCoachDate(summary.training.next_workout.scheduled_date)} — ${summary.training.next_workout.title}`
                    : 'Ближайшая тренировка пока не запланирована'}
              </span>
            </div>
            {activeProgram && (
              <button
                type="button"
                className="secondary"
                disabled={!capabilities.canMutatePrograms}
                onClick={onOpenCatalog}
              >
                Добавить упражнение
              </button>
            )}
          </div>
          {programs.map((program) => (
            <article
              className={`coach-client-program${program.id === focusedProgramId ? ' is-focused' : ''}`}
              key={program.id}
            >
              <div>
                <span className="eyebrow">
                  {program.is_active ? 'Текущая программа клиента' : 'Архив клиента'}
                </span>
                <strong>{program.title}</strong>
                <small>
                  Выполнено {program.workouts_completed} из {program.workouts_total} тренировок
                </small>
              </div>
              <Badge tone={program.is_active ? 'success' : 'neutral'}>
                {program.is_active ? 'Активна' : 'Архив'}
              </Badge>
              {program.is_active && (
                <>
                  {!capabilities.canMutatePrograms && (
                    <p className="muted demo-capability-notice" role="status">
                      Изменение этапов программы доступно после входа в рабочий кабинет.
                    </p>
                  )}
                  {!isDemo && (
                    <fieldset
                      className="demo-capability-fieldset"
                      disabled={!capabilities.canMutatePrograms}
                    >
                      <AssignedProgramDetails
                        programId={program.id}
                        currentRevisionNumber={program.current_revision_number}
                        startDate={program.start_date}
                        durationWeeks={program.duration_weeks}
                      />
                    </fieldset>
                  )}
                </>
              )}
            </article>
          ))}
        </div>
        {!capabilities.canMutatePrograms ? (
          <p className="muted">Изменение программ доступно в рабочем кабинете.</p>
        ) : canAssignProgram(client) && client.telegram_user_id != null ? (
          <ProgramAssignmentDisclosure key={`program-${client.id}`} client={client} />
        ) : (
          <p className="muted">
            {client.program_status === 'personal' || client.program_status === 'coach'
              ? 'Новую программу можно назначить после завершения текущей.'
              : 'Назначить программу сейчас нельзя.'}
          </p>
        )}
      </ClientDataSection>

      {focusedWorkoutId && (
        <ClientDataSection
          id="coach-client-workout"
          icon="nav-progress"
          title={'Тренировка №' + focusedWorkoutId}
          description="Отклик клиента"
          open
        >
          <ClientAnalytics
            clientId={client.id}
            clientName={clientDisplayName(client)}
            canComment={client.status === 'active'}
            canSchedule={capabilities.canManageCoach}
            focusedWorkoutId={focusedWorkoutId}
          />
        </ClientDataSection>
      )}
      <ClientDataSection
        id="coach-client-progress"
        icon="nav-progress"
        title="Тренировки, прогресс и замеры"
        description={adherenceText(summary)}
      >
        <ClientAnalytics
          clientId={client.id}
          clientName={clientDisplayName(client)}
          canComment={client.status === 'active'}
          canSchedule={capabilities.canManageCoach}
        />
        <Suspense fallback={<LoadingState />}>
          <Diary
            key={`diary-${client.id}`}
            clientId={client.id}
            readOnly={!capabilities.canMutateProgress}
            timeZone={client.timezone}
          />
        </Suspense>
      </ClientDataSection>

      <ClientDataSection
        id="coach-client-report"
        icon="checklist"
        title="Расширенный отчёт"
        description="Отчёт и комментарий клиента"
      >
        <CoachReportHandoffEntry clientId={client.id} enabled />
      </ClientDataSection>

      {nutrition ? (
        <ClientDataSection
          id="coach-client-nutrition"
          icon="nav-nutrition"
          title="Питание"
          description={
            summary?.nutrition.visible
              ? `${summary.nutrition.logged_days} учтённых дней питания за период`
              : 'Агрегаты питания не доступны'
          }
        >
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setNutritionDenied(false);
              setNutritionFocused(true);
            }}
          >
            Открыть питание клиента
          </Button>
          {summary && !summary.nutrition.visible ? (
            <EmptyState
              title="Нет доступа к сводке питания"
              text="Раздел не показывает дневник или состав приёмов пищи без разрешённого доступа."
            />
          ) : (
            <>
              {client.status === 'active' && (
                <NutritionPeriodReport
                  canExport={capabilities.canExport}
                  key={`nutrition-report-${client.id}`}
                  onAccessDenied={denyNutrition}
                  clientId={client.id}
                />
              )}
              {client.status === 'active' && capabilities.canMutateProfile && (
                <TrainerNutritionProposals
                  onAccessDenied={denyNutrition}
                  key={client.id}
                  clientId={client.id}
                  timeZone={client.timezone}
                />
              )}
              <NutritionForm
                key={JSON.stringify([client.id, client.kbju])}
                clientId={client.id}
                targetTelegramId={client.telegram_user_id}
                initial={client.kbju}
                timeZone={client.timezone}
                readOnly
              />
            </>
          )}
        </ClientDataSection>
      ) : (
        <p className="muted">Доступ к питанию закрыт</p>
      )}

      <ClientDataSection
        id="coach-client-profile"
        icon="nav-profile"
        title="Профиль клиента"
        description="Анкета, цель и параметры"
      >
        <ClientProfileEditor
          key={clientProfileKey(client)}
          client={client}
          readOnly={!capabilities.canMutateProfile}
        />
      </ClientDataSection>
      <ClientDataSection
        id="coach-client-notes"
        icon="edit"
        title="Заметки и задачи"
        description="Статус, встречи и задачи клиента"
      >
        <CoachClientOperationsCard
          clientId={client.id}
          operationalStatus={client.operational_status}
        />
      </ClientDataSection>
      <nav className="coach-client-quick-actions" aria-label="Данные клиента">
        <a
          href="#coach-client-review-workspace"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('review_check_in');
            revealClientSection('coach-client-review-workspace');
          }}
        >
          Проверка
        </a>
        <a
          href="#coach-client-timeline"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('review_workout');
            revealClientSection('coach-client-timeline');
          }}
        >
          Последние события
        </a>
        <a
          href="#coach-client-program"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('assign_program');
            revealClientSection('coach-client-program');
          }}
        >
          Программа
        </a>
        <a
          href="#coach-client-progress"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('progress');
            revealClientSection('coach-client-progress');
          }}
        >
          Прогресс
        </a>
        {nutrition && (
          <a
            href="#coach-client-nutrition"
            ref={nutritionTrigger}
            onClick={(event) => {
              event.preventDefault();
              onQuickAction('nutrition');
              setNutritionDenied(false);
              setNutritionFocused(true);
            }}
          >
            Питание
          </a>
        )}
        <a
          href="#coach-client-profile"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('profile');
            revealClientSection('coach-client-profile');
          }}
        >
          Профиль
        </a>
        <a
          href="#coach-client-report"
          onClick={(event) => {
            event.preventDefault();
            onQuickAction('report');
            revealClientSection('coach-client-report');
          }}
        >
          Отчёт
        </a>
      </nav>
      <details className="client-extras">
        <summary className="yfc-disclosure-summary">
          Сводка и группы клиента
          <DisclosureIcon />
        </summary>
        <p>
          Цель: {coachGoalLabel(client.goal)} · Операционный статус:{' '}
          {operationalStatusLabel(client.operational_status)}
        </p>
        <ClientSummaryFacts summary={summary} />
        <ClientLabelsEditor client={client} key={client.id} />
      </details>
    </article>
  );
}

export default function CoachPage({
  demo,
  renderShell = true,
  onDemoTabChange,
}: {
  demo?: DemoAppShellConfig;
  renderShell?: boolean;
  onDemoTabChange?: (tab: CoachTab) => void;
} = {}) {
  const { user } = useAuth();
  const { navigate, path, search } = useNavigation();
  const runtime = useRuntime();
  const isMiniApp = Boolean(window.Telegram?.WebApp?.initData);
  const capabilities = useRuntimeCapabilities();
  const { toast, confirm } = useFeedback();
  const queryClient = useQueryClient();
  const searchParams = new URLSearchParams(search);
  const operation = runtime.kind !== 'demo' ? operationDestination(searchParams) : null;
  const routeDestination = operation ? null : coachDestination(searchParams);
  // DemoCabinet remounts this page on URL changes, then handles local selections in place.
  const [demoDestination, setDemoDestination] = useState(routeDestination);
  const target = runtime.kind === 'demo' ? demoDestination : routeDestination;
  const invalidDestination = target === 'invalid';
  const destination = invalidDestination ? null : target;
  const routeTab = operation
    ? 'tools'
    : invalidDestination
      ? 'clients'
      : coachTabFromSearch(search);
  const routeTool = coachToolFromSearch(searchParams.get('tool'));
  const [localTab, setLocalTab] = useState<CoachTab>(routeTab);
  const [localTool, setLocalTool] = useState<CoachTool | null>(routeTool);
  const tab = runtime.kind === 'demo' ? localTab : routeTab;
  useEffect(() => {
    if (runtime.kind === 'demo') onDemoTabChange?.(tab);
  }, [onDemoTabChange, runtime.kind, tab]);
  const activeTool = runtime.kind === 'demo' ? localTool : routeTool;
  const [catalogClientId, setCatalogClientId] = useState<number | null>(null);
  const clientDetailOpen = Boolean(destination || invalidDestination);
  const usefulActionStartedAt = useRef<number | null>(null);
  const usefulActionTracked = useRef(false);
  const inboxPosition: InboxPosition | undefined =
    user && window.history.state?.inboxOwner === user.id
      ? window.history.state.inboxPosition
      : undefined;
  const returnToInbox = () =>
    navigate(
      coachPathForTab('today'),
      false,
      fromInbox && user ? { inboxOwner: user.id, inboxPosition } : undefined,
    );
  const fromInbox = inboxPosition?.destination === path + search;
  const leaveDetail = () => {
    if (runtime.kind === 'demo') setDemoDestination(null);
    else if (fromInbox || operation) returnToInbox();
    else navigate(coachPathForTab('clients'), true);
  };
  useTelegramOverlayBackButton(clientDetailOpen || Boolean(operation), leaveDetail);

  const markDemoStep = useCallback(
    (step: 'attention' | 'client' | 'workout' | 'progress' | 'task' | 'return') => {
      if (runtime.kind !== 'demo') return;
      runtime.onNavigate?.(`/coach?demo_step=${step}`);
    },
    [runtime],
  );

  useEffect(() => {
    usefulActionStartedAt.current = performance.now();
  }, []);

  useEffect(() => {
    if (user?.is_coach) {
      trackProductEvent(
        { name: 'trainer_workspace_viewed', surface: productEventSurface() },
        { dedupe: 'session' },
      );
      trackProductEvent(
        { name: 'coach_home_viewed', surface: productEventSurface() },
        { dedupe: 'session' },
      );
    }
  }, [user?.is_coach]);
  const [clientSearch, setClientSearch] = useState('');
  const [clientFilter, setClientFilter] = useState<CoachClientFilter>('all');
  const [clientLabelFilter, setClientLabelFilter] = useState('');
  const [programSearch, setProgramSearch] = useState('');
  const [inviteLink, setInviteLink] = useState<InviteLink | null>(null);
  const [inviteCreating, setInviteCreating] = useState(false);

  const trackCoachUsefulAction = () => {
    recordCoachUsefulAction(usefulActionStartedAt, usefulActionTracked);
  };

  const trackCoachQuickAction = (kind: CoachQuickActionKind) => {
    trackCoachUsefulAction();
    if (kind === 'review_workout') markDemoStep('workout');
    if (kind === 'progress') markDemoStep('progress');
    trackProductEvent({
      name: 'coach_quick_action_used',
      surface: productEventSurface(),
      kind,
    });
  };
  const clients = useQuery({
    queryKey: queryKeys.trainer.clients,
    queryFn: ({ signal }) => api<Client[]>('/api/v1/coach/clients', { signal }),
    refetchOnMount: 'always',
    refetchInterval: LIVE_DATA_REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: 'always',
  });
  const programs = useQuery({
    queryKey: ['coach', 'programs'],
    queryFn: ({ signal }) =>
      api<CoachAssignedProgram[]>('/api/v1/coach/assigned-programs', { signal }),
    refetchOnMount: 'always',
    refetchInterval: LIVE_DATA_REFETCH_INTERVAL_MS,
    refetchOnWindowFocus: 'always',
  });
  const roster = clients.isError || !clients.isFetchedAfterMount ? undefined : clients.data;
  const rosterStates = roster?.map((c) => [c.id, c.status, c.program_status].join(':')).join(',');
  const previousStates = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (rosterStates == null || rosterStates === previousStates.current) return;
    const changed = previousStates.current !== undefined;
    previousStates.current = rosterStates;
    if (!changed) return;
    const { inbox, attention, capacity, clientSummaries } = queryKeys.trainer;
    for (const queryKey of [inbox, attention, capacity, clientSummaries]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  }, [rosterStates, queryClient]);
  const visiblePrograms = useMemo(() => {
    if (!roster || programs.isError || !programs.isFetchedAfterMount) return [];
    const active = new Map(
      roster.filter((c) => c.status === 'active').map((c) => [c.id, c.program_status]),
    );
    return (programs.data ?? []).filter((p) =>
      p.is_active ? active.get(p.client_id) === 'coach' : active.has(p.client_id),
    );
  }, [roster, programs.data, programs.isError, programs.isFetchedAfterMount]);
  const clientSummaries = useQuery({
    queryKey: queryKeys.trainer.clientSummaries,
    queryFn: loadCoachClientSummaries,
    enabled: tab === 'clients' && Boolean(roster?.some((client) => client.status === 'active')),
    refetchInterval: tab === 'clients' ? LIVE_DATA_REFETCH_INTERVAL_MS : false,
    refetchOnWindowFocus: 'always',
  });
  const summaryMap = useMemo(
    () =>
      new Map(
        (clientSummaries.data?.items ?? []).map((summary) => [summary.user_id, summary] as const),
      ),
    [clientSummaries.data?.items],
  );
  const selectedId =
    operation && operation !== 'invalid'
      ? operation.clientId
      : (destination?.clientId ?? (activeTool === 'catalog' ? catalogClientId : null));
  const candidate =
    invalidDestination || clients.isError
      ? null
      : selectedId != null
        ? roster?.find((client) => client.id === selectedId && client.status === 'active')
        : null;
  const access = useClientAccess(runtime.kind === 'demo' ? null : (candidate?.id ?? null));
  const selected = access.allowed ? candidate : null;
  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      api(path, { method, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['coach'] });
      setCatalogClientId(null);
      if (runtime.kind === 'demo') setDemoDestination(null);
      else navigate(coachPathForTab('clients'), true);
      toast('Данные тренера обновлены');
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });
  const filteredPrograms = useMemo(() => {
    const q = programSearch.toLowerCase();
    return visiblePrograms.filter(
      (item) =>
        !q ||
        `${item.title} ${item.client_full_name} ${item.client_username}`.toLowerCase().includes(q),
    );
  }, [visiblePrograms, programSearch]);
  const selectedPrograms = useMemo(
    () => visiblePrograms.filter((item) => item.client_id === selected?.id),
    [visiblePrograms, selected?.id],
  );
  const activeClients = useMemo(
    () => (roster ?? []).filter((client) => client.status === 'active'),
    [roster],
  );
  const clientLabels = useMemo(
    () =>
      Array.from(new Set((roster ?? []).flatMap((client) => client.labels ?? []))).sort(
        (left, right) => left.localeCompare(right, 'ru'),
      ),
    [roster],
  );
  useEffect(() => {
    if (runtime.kind === 'demo' || !user?.is_coach || activeClients.length === 0) return;
    trackProductEvent(
      { name: 'trainer_first_client_connected', surface: productEventSurface() },
      { dedupe: 'session' },
    );
  }, [activeClients.length, runtime.kind, user?.is_coach]);
  const pendingCount = (roster ?? []).filter((client) => client.status === 'pending').length;
  const [paymentPeriod, setPaymentPeriod] = useState<number>();
  const [memberFilter, setMemberFilter] = useState<number[] | null>(null);
  const [programTargets, setProgramTargets] = useState<ProgramTargets>();
  const [previousTab, setPreviousTab] = useState(tab);
  if (previousTab !== tab) {
    setPreviousTab(tab);
    if (tab === 'today') {
      setClientSearch('');
      setClientFilter('all');
      setClientLabelFilter('');
      setMemberFilter(null);
    }
    if (previousTab === 'programs') setProgramTargets(undefined);
  }
  const filteredClients = useMemo(
    () =>
      filterCoachClients({
        clients: (roster ?? []).filter((c) => !memberFilter || memberFilter.includes(Number(c.id))),
        filter: clientFilter,
        labelFilter: clientLabelFilter,
        search: clientSearch,
        summaries: summaryMap,
      }),
    [memberFilter, clientLabelFilter, clientFilter, clientSearch, roster, summaryMap],
  );

  const hiddenSelection = selected && !filteredClients.some((c) => c.id === selected.id);
  // A deep link can select a client below the visible portion of the desktop list.
  useEffect(() => {
    if (tab !== 'clients' || !selected?.id || hiddenSelection) return;
    const row = document.querySelector<HTMLElement>('[data-roster-id="' + selected.id + '"]');
    const list = row?.closest<HTMLElement>('.coach-client-list');
    if (!row || !list || list.scrollHeight <= list.clientHeight) return;
    const rect = row.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom)
      list.scrollTop += rect.top - bounds.top;
  }, [tab, selected?.id, hiddenSelection]);
  const lastRow = useRef<{ id: number; top: number } | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (tab !== 'clients' || clientDetailOpen || !roster || !lastRow.current) return;
    const frame = requestAnimationFrame(() => {
      const pos = lastRow.current;
      if (!pos) return;
      lastRow.current = null;
      const control =
        document.querySelector<HTMLElement>('[data-roster-id="' + pos.id + '"]') ??
        searchField.current;
      if (!control) return;
      control.focus({ preventScroll: true });
      if (!window.matchMedia('(min-width:1024px)').matches)
        window.scrollBy({
          top: control.getBoundingClientRect().top - pos.top,
          behavior: 'instant',
        });
      else control.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [tab, clientDetailOpen, roster]);
  function clearFilters() {
    setClientSearch('');
    setClientFilter('all');
    setClientLabelFilter('');
    setMemberFilter(null);
    searchField.current?.focus();
  }
  const selectedSummary =
    selected?.id && !clientSummaries.isError ? summaryMap.get(selected.id) : undefined;
  if (!user?.is_coach) return <Redirect to="/app" />;
  const copyInvite = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast('Приглашение скопировано');
    } catch {
      toast('Не удалось скопировать автоматически — выделите значение вручную.', 'error');
    }
  };
  const createInvite = async () => {
    if (!capabilities.canManageCoach) {
      toast('Приглашения доступны только в рабочем кабинете.', 'error');
      return;
    }
    const firstInvite = (clients.data ?? []).length === 0;
    setInviteCreating(true);
    try {
      const result = await api<InviteLink>('/api/v1/coach/invite-links', {
        method: 'POST',
      });
      setInviteLink(result);
      trackGrowthEvent('client_invited');
      if (firstInvite) {
        trackProductEvent(
          { name: 'trainer_first_invite_created', surface: productEventSurface() },
          { dedupe: 'session' },
        );
      }
      await queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients });
      if (result.web_url || result.url) await copyInvite(result.web_url || result.url || '');
      else toast('Приглашение создано');
    } catch (reason) {
      toast((reason as Error).message, 'error');
    } finally {
      setInviteCreating(false);
    }
  };

  const navigateCoach = (destination: CoachTab, filter?: CoachClientFilter) => {
    if (
      destination === 'today' ||
      destination === 'clients' ||
      destination === 'programs' ||
      destination === 'tools'
    ) {
      trackProductEvent({
        name: 'coach_navigation_selected',
        surface: productEventSurface(),
        destination,
      });
    }
    if (destination === 'today') markDemoStep('return');

    if (filter) setClientFilter(filter);
    setLocalTab(destination);
    setLocalTool(null);
    if (destination !== 'clients') setDemoDestination(null);
    const nextPath = coachPathForTab(destination);
    if (runtime.kind !== 'demo' && `${path}${search}` !== nextPath) navigate(nextPath);
  };

  const openCoachTool = (tool: CoachTool) => {
    setPaymentPeriod(undefined);
    setLocalTab('tools');
    setLocalTool(tool);
    setDemoDestination(null);
    if (runtime.kind !== 'demo') {
      const nextPath = `/coach?tab=tools&tool=${tool}`;
      if (`${path}${search}` !== nextPath) navigate(nextPath);
    }
  };

  const openClient = (clientId: number, programId?: number) => {
    trackCoachUsefulAction();
    markDemoStep('client');
    trackProductEvent({
      name: 'trainer_client_opened',
      surface: productEventSurface(),
    });
    trackProductEvent({
      name: 'coach_client_opened',
      surface: productEventSurface(),
    });
    if (runtime.kind === 'demo') {
      setDemoDestination({ clientId, section: programId ? 'program' : 'client', programId });
      setLocalTab('clients');
    } else {
      navigate(
        `/coach?tab=clients&client_id=${clientId}${programId ? `&focus=program&program_id=${programId}` : ''}`,
      );
    }
  };

  const firstClient = roster && activeClients.length === 0;
  const trainerTabs = ((!demo && !isMiniApp) || demo?.trainerNavigation) && (
    <div className="coach-os-desktop-nav">
      <SegmentedControl
        ariaLabel="Разделы тренера"
        orientation={renderShell ? 'vertical' : 'horizontal'}
        options={TRAINER_DESTINATIONS.map(({ key, label, icon }) => ({
          value: key,
          label: (
            <>
              {renderShell && <AppNavigationIcon name={icon} />}
              {label}
            </>
          ),
        }))}
        value={tab}
        onChange={(value) => {
          const target = TRAINER_DESTINATIONS.find((entry) => entry.key === value);
          if (target) navigateCoach(target.key);
        }}
      />
    </div>
  );
  const content = (
    <div
      data-coach-tab={tab}
      className={`page-stack app-section app-section--programs app-section--design-v2 coach-workspace--design-v2 coach-os${clientDetailOpen ? ' is-client-detail-open' : ''}`}
    >
      <TrainerModeSwitch
        mode="clients"
        clientName={
          clientDetailOpen && !hiddenSelection && selected ? clientDisplayName(selected) : undefined
        }
        returnTo={demo ? undefined : coachPathForTab(tab)}
      />
      <header className="coach-os-header">
        <div>
          <h1>
            {tab === 'today'
              ? 'Сегодня'
              : tab === 'clients'
                ? 'Клиенты'
                : tab === 'programs'
                  ? 'Программы'
                  : activeTool === 'finance'
                    ? 'Оплаты'
                    : activeTool === 'schedule'
                      ? 'Календарь'
                      : activeTool === 'tasks'
                        ? 'Задачи'
                        : 'Ещё'}
          </h1>
          {tab === 'today' && (
            <p>
              {new Intl.DateTimeFormat('ru-RU', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                timeZone: user.profile?.timezone || 'Europe/Moscow',
              }).format(new Date())}
            </p>
          )}
        </div>
        {operation ? (
          <Button variant="ghost" onClick={returnToInbox}>
            <Icon name="arrow-left" size={16} />К событиям
          </Button>
        ) : tab === 'tools' && activeTool && !demo ? (
          <Button variant="ghost" onClick={() => navigateCoach('tools')}>
            <Icon name="arrow-left" size={16} />К инструментам
          </Button>
        ) : (
          !firstClient && (
            <div className="coach-os-header__actions app-action-group">
              <Button
                aria-label="Пригласить клиента"
                variant="secondary"
                className="coach-os-header__invite"
                disabled={inviteCreating || !capabilities.canManageCoach}
                onClick={() => void createInvite()}
                type="button"
              >
                <Icon name="plus" size={16} /> {inviteCreating ? 'Создаём…' : 'Пригласить'}
              </Button>
            </div>
          )
        )}
      </header>
      {inviteLink && activeTool !== 'invitations' && (
        <CoachInviteCard
          inviteLink={inviteLink}
          inviteCreating={inviteCreating}
          inviteDisabled={!capabilities.canManageCoach}
          onCreate={() => void createInvite()}
          onCopy={copyInvite}
        />
      )}

      {!renderShell && trainerTabs}
      {demo && !demo.trainerNavigation && (
        <nav className="coach-os-nav" aria-label="Разделы тренера">
          {(
            [
              ['today', 'Сегодня'],
              ['clients', 'Клиенты'],
              ['programs', 'Программы'],
              ['tools', 'Ещё · инструменты'],
            ] as const
          ).map(([key, label]) => (
            <button
              type="button"
              aria-current={tab === key ? 'page' : undefined}
              data-yfc-choice="compact"
              className={tab === key ? 'is-active' : 'secondary'}
              aria-label={key === 'tools' ? label : undefined}
              onClick={() => navigateCoach(key)}
              onKeyDown={handleTabKeyDown}
              key={key}
            >
              <span className="coach-os-nav__label coach-os-nav__label--desktop">{label}</span>
              <span
                className="coach-os-nav__label coach-os-nav__label--mobile"
                aria-hidden={key === 'tools' ? true : undefined}
              >
                {key === 'tools' ? 'Ещё' : label}
              </span>
            </button>
          ))}
        </nav>
      )}
      <section
        className="page-stack"
        aria-label={
          tab === 'today'
            ? 'Сегодня'
            : tab === 'clients'
              ? 'Клиенты'
              : tab === 'programs'
                ? 'Программы'
                : 'Инструменты'
        }
      >
        {tab === 'today' &&
          (clients.isError ? (
            <ErrorState
              message="Не удалось проверить список клиентов."
              retry={() => void clients.refetch()}
            />
          ) : !roster ? (
            <LoadingState label="Загружаем клиентов…" />
          ) : firstClient ? (
            <CoachZeroState
              inviteCreating={inviteCreating}
              inviteDisabled={!capabilities.canManageCoach}
              pendingCount={pendingCount}
              onInvite={() => void createInvite()}
            />
          ) : (
            <>
              <CoachToday
                practice={
                  runtime.kind !== 'demo' && capabilities.canManageCoach ? (
                    <CoachPractice
                      key={user.id}
                      owner={user.id}
                      clients={activeClients}
                      onTool={openCoachTool}
                      onClient={openClient}
                    />
                  ) : null
                }
                clients={roster}
                programs={visiblePrograms}
                clientsLoading={clients.isLoading || !clients.isFetchedAfterMount}
                programsLoading={programs.isPending}
                pendingCount={pendingCount}
                onNavigate={(destination, filter) => navigateCoach(destination, filter)}
                inboxPosition={inboxPosition}
                onAttentionAction={(position) => {
                  markDemoStep('attention');
                  if (runtime.kind === 'demo') return false;
                  const state = { inboxOwner: user.id, inboxPosition: position };
                  window.history.replaceState({ ...window.history.state, ...state }, '');
                  navigate(position.destination, false, state);
                  return true;
                }}
              />
            </>
          ))}
        {tab === 'clients' && (
          <>
            {clientSummaries.error && activeClients.length > 0 && (
              <div className="coach-summary-warning" role="status">
                Краткие показатели временно недоступны. Список клиентов и подробные разделы
                продолжают работать.
                <button className="secondary" onClick={() => void clientSummaries.refetch()}>
                  Повторить
                </button>
              </div>
            )}
            {roster && activeClients.length === 0 && (
              <CoachZeroState
                inviteCreating={inviteCreating}
                inviteDisabled={!capabilities.canManageCoach}
                pendingCount={pendingCount}
                onInvite={() => void createInvite()}
              />
            )}
            <div className={`coach-client-workspace${clientDetailOpen ? ' is-client-open' : ''}`}>
              <Card className="coach-client-roster" title="Клиенты" collapsible={false}>
                <div className="coach-client-tools">
                  <label className="field client-search">
                    <span>Найти клиента</span>
                    <Icon name="search" size={20} />
                    <input
                      ref={searchField}
                      type="search"
                      placeholder="Имя или имя пользователя"
                      value={clientSearch}
                      onChange={(event) => setClientSearch(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Показать</span>
                    <select
                      value={clientFilter}
                      onChange={(event) => setClientFilter(event.target.value as CoachClientFilter)}
                    >
                      <option value="all">Все</option>
                      <option value="attention">Нет тренировок 7+ дней</option>
                      <option value="recent">Тренировались за 7 дней</option>
                      <option value="without_program">Без активной программы</option>
                      <option value="pending">Ожидают подключения</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Группа</span>
                    <select
                      aria-label="Группа"
                      value={clientLabelFilter}
                      onChange={(event) => setClientLabelFilter(event.target.value)}
                    >
                      <option value="">Все группы</option>
                      {clientLabels.map((label) => (
                        <option key={label} value={label}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="client-roster-count" role="status">
                  <span>Найдено · {filteredClients.length}</span>
                  {(clientSearch ||
                    memberFilter ||
                    clientFilter !== 'all' ||
                    clientLabelFilter) && (
                    <button type="button" className="text-button" onClick={clearFilters}>
                      Сбросить фильтры
                    </button>
                  )}
                </div>
                {clients.isLoading || !clients.isFetchedAfterMount ? (
                  <LoadingState />
                ) : clients.error ? (
                  <ErrorState message={(clients.error as Error).message} />
                ) : !clients.data?.length ? (
                  <EmptyState
                    title="Клиентов пока нет"
                    text="Создайте приглашение, чтобы начать работу."
                  />
                ) : !filteredClients.length ? (
                  <EmptyState
                    title="Клиенты не найдены"
                    text="Измените запрос или выберите другой фильтр."
                  />
                ) : (
                  <div className="coach-client-list">
                    {filteredClients.map((client) => {
                      const summary = client.id ? summaryMap.get(client.id) : undefined;
                      return (
                        <article
                          className={`coach-client-row${selected?.id === client.id ? ' selected' : ''}`}
                          key={client.id || `invite-${client.invite_id}`}
                        >
                          <button
                            className="coach-client-row__main text-button"
                            data-yfc-choice="compact"
                            aria-pressed={!!client.id && client.id === selected?.id}
                            data-roster-id={client.id}
                            disabled={!client.id || client.status !== 'active'}
                            onClick={(event) => {
                              if (!client.id) return;
                              lastRow.current = {
                                id: client.id,
                                top: event.currentTarget.getBoundingClientRect().top,
                              };
                              openClient(client.id);
                            }}
                          >
                            <ClientInitials client={client} />
                            <span className="coach-client-row__identity">
                              <strong>{clientDisplayName(client)}</strong>
                              <small>
                                {client.username
                                  ? '@' + client.username
                                  : client.id
                                    ? 'Клиент №' + client.id
                                    : ''}
                              </small>
                              <small>{clientProgramLabel(client)}</small>
                              {(client.labels ?? []).length > 0 && (
                                <span className="coach-client-row__labels">
                                  {(client.labels ?? []).map((label) => (
                                    <Badge key={label} tone="neutral">
                                      {label}
                                    </Badge>
                                  ))}
                                </span>
                              )}
                            </span>
                            {client.status === 'active' ? (
                              <span className="coach-client-row__signals">
                                <span
                                  className={needsCoachAttention(summary) ? 'is-attention' : ''}
                                >
                                  {activityLabel(summary?.training.last_completed_workout_on)}
                                </span>
                                {summary?.adherence.workouts?.status === 'available' && (
                                  <small>{adherenceText(summary)}</small>
                                )}
                              </span>
                            ) : (
                              <Badge tone="warning">Ожидает</Badge>
                            )}
                          </button>
                          <details className="coach-client-row__menu">
                            <summary
                              className="yfc-disclosure-summary"
                              aria-label={`Действия: ${clientDisplayName(client)}`}
                            >
                              <DisclosureIcon />
                            </summary>
                            <button
                              className="btn-danger"
                              disabled={!capabilities.canManageCoach}
                              onClick={async () => {
                                if (
                                  await confirm({
                                    title:
                                      client.status === 'pending'
                                        ? 'Отозвать приглашение?'
                                        : 'Завершить работу с клиентом?',
                                    message: clientDisplayName(client),
                                    confirmText:
                                      client.status === 'pending' ? 'Отозвать' : 'Завершить',
                                  })
                                )
                                  mutation.mutate({
                                    path: client.id
                                      ? `/api/v1/coach/clients/${client.id}`
                                      : `/api/v1/coach/client-invites/id/${client.invite_id}`,
                                    method: 'DELETE',
                                  });
                              }}
                            >
                              {client.status === 'pending'
                                ? 'Отозвать приглашение'
                                : 'Завершить работу'}
                            </button>
                          </details>
                        </article>
                      );
                    })}
                  </div>
                )}
              </Card>
              {clientDetailOpen &&
              ((candidate && !access.allowed && !access.failed) ||
                clients.isPending ||
                !clients.isFetchedAfterMount ||
                (destination?.programId &&
                  (programs.isPending || !programs.isFetchedAfterMount))) ? (
                <LoadingState label="Загружаем карточку клиента…" />
              ) : clientDetailOpen &&
                (!selected ||
                  (destination?.programId &&
                    !selectedPrograms.some((p) => p.id === destination.programId))) ? (
                <div className="coach-client-detail">
                  <EmptyState
                    title="Ссылка недоступна"
                    text="Проверьте ссылку или выберите клиента заново."
                  />
                  <Button onClick={() => navigateCoach('today')}>К событиям</Button>
                </div>
              ) : hiddenSelection || !selected?.id ? (
                <div className="coach-client-detail client-placeholder">
                  <EmptyState
                    title={
                      hiddenSelection || !filteredClients.length
                        ? 'Карточка закрыта'
                        : 'Выберите клиента'
                    }
                    text={
                      hiddenSelection
                        ? 'Выбранного клиента нет в списке. Действия недоступны.'
                        : 'Здесь откроются отчёты, программа и задачи выбранного клиента.'
                    }
                  />
                  {hiddenSelection && (
                    <Button variant="secondary" onClick={leaveDetail}>
                      К списку клиентов
                    </Button>
                  )}
                </div>
              ) : (
                selected.status === 'active' && (
                  <CoachClientDetail
                    key={[
                      selected.id,
                      access.relationship,
                      destination?.section,
                      destination?.checkInId,
                      destination?.workoutId,
                      destination?.programId,
                    ].join(':')}
                    nutritionAllowed={runtime.kind === 'demo' || access.nutrition}
                    revalidate={access.revalidate}
                    client={selected}
                    destination={destination}
                    fromInbox={fromInbox}
                    onBack={leaveDetail}
                    onOverview={() => selected.id && openClient(selected.id)}
                    onOpenCatalog={() => {
                      if (!selected.id) return;
                      setCatalogClientId(selected.id);
                      openCoachTool('catalog');
                    }}
                    onFocusWorkout={(workoutId) => {
                      trackCoachQuickAction('review_workout');
                      if (!selected.id) return;
                      if (runtime.kind === 'demo')
                        setDemoDestination({
                          clientId: selected.id,
                          section: 'workout',
                          workoutId,
                        });
                      else navigate(`/coach?client_id=${selected.id}&workout_id=${workoutId}`);
                    }}
                    onFocusCheckIn={(checkInId) => {
                      trackCoachQuickAction('review_check_in');
                      if (!selected.id) return;
                      if (runtime.kind === 'demo')
                        setDemoDestination({ clientId: selected.id, section: 'review', checkInId });
                      else navigate(coachCheckInPath(selected.id, checkInId));
                    }}
                    onQuickAction={trackCoachQuickAction}
                    programs={selectedPrograms}
                    summary={selectedSummary}
                  />
                )
              )}
            </div>
            {runtime.kind !== 'demo' && capabilities.canManageCoach && !clientDetailOpen && (
              <CoachGroups
                key={user.id}
                owner={user.id}
                clients={activeClients}
                onFilter={setMemberFilter}
                onPrograms={(targets) => {
                  setProgramTargets(targets);
                  navigateCoach('programs');
                }}
              />
            )}
          </>
        )}
        {tab === 'programs' && (
          <Suspense fallback={<LoadingState />}>
            <CoachProgramOperations
              owner={user.id}
              key={user.id}
              initialTargets={programTargets}
              clients={roster}
              retryRoster={clients.isError ? () => void clients.refetch() : undefined}
              programs={visiblePrograms}
            />
          </Suspense>
        )}
        {tab === 'programs' && (
          <Card className="coach-programs-card" title="Программы клиентов">
            <label className="coach-programs-search">
              <span className="sr-only">Поиск по клиенту или программе</span>
              <Icon className="coach-programs-search__icon" name="search" size={20} />
              <input
                aria-label="Поиск по клиенту или программе"
                placeholder="Поиск по клиенту или программе"
                type="search"
                value={programSearch}
                onChange={(e) => setProgramSearch(e.target.value)}
              />
            </label>
            {programs.isLoading ? (
              <LoadingState />
            ) : programs.error ? (
              <ErrorState message={(programs.error as Error).message} />
            ) : !filteredPrograms.length ? (
              <EmptyState title="Назначений не найдено" />
            ) : (
              <div className="list-grid">
                {filteredPrograms.map((item) => (
                  <article className="coach-program-row" key={item.id}>
                    <div className="coach-program-row__main">
                      <span className="eyebrow">Программа клиента</span>
                      <strong>{item.title}</strong>
                      <p>{item.client_full_name || item.client_username || 'Клиент'}</p>
                      <small>
                        Назначена {new Date(item.assigned_at).toLocaleDateString('ru-RU')}
                        {item.next_workout_date
                          ? ` · следующая ${new Date(`${item.next_workout_date}T12:00:00`).toLocaleDateString('ru-RU')}`
                          : ''}
                      </small>
                    </div>
                    <div className="coach-program-row__progress">
                      <Badge tone={item.is_active ? 'success' : 'neutral'}>
                        {item.is_active ? 'Активна' : 'Архив'}
                      </Badge>
                      <strong>
                        {item.workouts_completed} / {item.workouts_total}
                      </strong>
                      <span>тренировок выполнено</span>
                    </div>
                    <div className="coach-program-row__actions">
                      <button
                        type="button"
                        onClick={() => {
                          openClient(item.client_id, item.id);
                        }}
                      >
                        Открыть клиента
                      </button>
                      {item.is_active && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={!capabilities.canMutatePrograms || !capabilities.canManageCoach}
                          onClick={() => {
                            setCatalogClientId(item.client_id);
                            openCoachTool('catalog');
                          }}
                        >
                          Добавить упражнение
                        </button>
                      )}
                    </div>
                    {item.is_active && (
                      <>
                        {!capabilities.canMutatePrograms && (
                          <p className="muted demo-capability-notice" role="status">
                            Изменение этапов программы доступно после входа в рабочий кабинет.
                          </p>
                        )}
                        {runtime.kind !== 'demo' && (
                          <fieldset
                            className="demo-capability-fieldset"
                            disabled={!capabilities.canMutatePrograms}
                          >
                            <AssignedProgramDetails
                              programId={item.id}
                              currentRevisionNumber={item.current_revision_number}
                              startDate={item.start_date}
                              durationWeeks={item.duration_weeks}
                            />
                          </fieldset>
                        )}
                      </>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Card>
        )}
        {tab === 'tools' && (
          <>
            {operation ? (
              <CoachOperationDetail
                key={search}
                target={operation}
                owner={user.id}
                clients={
                  clients.isError || access.failed
                    ? []
                    : access.allowed
                      ? roster && activeClients
                      : undefined
                }
                timezone={user.profile?.timezone}
              />
            ) : activeTool === 'reviews' ? (
              <CoachCheckInReviews timezone={user.profile?.timezone} />
            ) : activeTool === 'templates' ? (
              <CoachCheckInTemplates
                canManage={capabilities.canManageCoach}
                clients={activeClients}
              />
            ) : activeTool === workflowsTool ? (
              <CoachWorkflowTemplates
                canManage={capabilities.canManageCoach}
                clients={activeClients}
              />
            ) : activeTool === 'analytics' ? (
              <>
                {runtime.kind !== 'demo' && capabilities.canManageCoach && (
                  <CoachPractice
                    key={user.id}
                    owner={user.id}
                    clients={activeClients}
                    onTool={openCoachTool}
                    onClient={openClient}
                    initialPeriod={paymentPeriod}
                    analytics
                  />
                )}
                <CoachRosterAnalytics
                  clients={roster ?? []}
                  onOpenClient={openClient}
                  programs={visiblePrograms}
                  summaries={clientSummaries.data}
                />
              </>
            ) : activeTool === 'schedule' || activeTool === 'tasks' || activeTool === 'finance' ? (
              <div className={activeTool === 'finance' ? 'coach-finance' : undefined}>
                {activeTool === 'finance' &&
                  runtime.kind !== 'demo' &&
                  capabilities.canManageCoach && (
                    <CoachPractice
                      key={user.id}
                      owner={user.id}
                      clients={activeClients}
                      onTool={openCoachTool}
                      onClient={openClient}
                      analytics
                      finance
                    />
                  )}
                <CoachOperationsPanel
                  clients={activeClients}
                  onDemoStep={markDemoStep}
                  onNavigate={openCoachTool}
                  onOpenClient={openClient}
                  onPeriod={(id) => {
                    openCoachTool('analytics');
                    setPaymentPeriod(id);
                  }}
                  surface={activeTool}
                  timezone={user.profile?.timezone}
                />
              </div>
            ) : activeTool === 'invitations' ? (
              <>
                <CoachInviteCard
                  alwaysVisible
                  inviteLink={inviteLink}
                  inviteCreating={inviteCreating}
                  inviteDisabled={!capabilities.canManageCoach}
                  onCreate={() => void createInvite()}
                  onCopy={copyInvite}
                />
                <Button
                  className="coach-invite-pending-action"
                  onClick={() => navigateCoach('clients', 'pending')}
                  type="button"
                  variant="secondary"
                >
                  Открыть ожидающие подключения{pendingCount ? ` · ${pendingCount}` : ''}
                  <Icon name="arrow-right" size={16} />
                </Button>
              </>
            ) : activeTool === 'catalog' ? (
              <ExerciseCatalog
                canCreate={capabilities.canCreateCatalog}
                canAssign={capabilities.canMutatePrograms && capabilities.canManageCoach}
                targetTelegramId={selected?.telegram_user_id}
              />
            ) : (
              <CoachToolsHub onNavigate={openCoachTool} />
            )}
          </>
        )}
      </section>
    </div>
  );
  const workspace = <Suspense fallback={<LoadingState />}>{content}</Suspense>;
  return renderShell ? (
    <AppShell demo={demo} trainerTabs={trainerTabs}>
      {workspace}
    </AppShell>
  ) : (
    workspace
  );
}
