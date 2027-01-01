import { AppFocus } from '../../features/profile/AppFocus';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppShell, type AppSection, type DemoAppShellConfig } from '../../app/AppShell';
import '../../styles/react.css';
import '../../styles/design-v2.css';
import '../../styles/ux-ia-redesign.css';
import { useAuth } from '../../app/AuthProvider';
import { useQuickAddReturn } from '../../app/useQuickAddReturn';
import {
  authRecoveryMessage,
  providerLabel,
  safeOAuthProvider,
} from '../../shared/auth/oauthRecovery';
import { TelegramLinkPrompt } from '../../features/account/TelegramLinkPrompt';
import { TodayDashboard } from '../../features/dashboard/TodayDashboard';
import type { WorkoutNavigationTarget } from '../../features/workouts/WorkoutHistory';
import { AppLink, focusedContextReturn, useNavigation } from '../../shared/navigation/router';
import { Badge, Card, DisclosureIcon } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { AiCoachSettingsCard, useAiCoachStatus } from '../../features/ai/AiCoachExperience';
import { AiCoachContextualEntry } from '../../features/ai/AiCoachContextualEntry';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { useSemanticMotion } from '../../shared/ui/useSemanticMotion';
import { programProfileReadiness } from '../../features/profile/programReadiness';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';
import { parseProgressSelection, parseProgressView } from '../../features/workouts/progressPeriods';
import type { NutritionTargetsDraft } from '../../features/nutrition/NutritionTargets';
import type { MealType } from '../../features/nutrition/FoodPickerDialog';
import '../../styles/pulse-concepts.css';
import '../../styles/semantic-cards.css';
import { useRuntime, useRuntimeCapabilities } from '../../shared/runtime/runtime';
import { feedbackRoute, notificationCenter } from '../../shared/navigation/feedback';
import { positiveIntegerParam } from '../../shared/navigation/routeParams';
import { useExerciseNoteSync } from '../../features/workouts/useExerciseNoteSync';
import {
  ActiveWorkoutSyncNotice,
  ActiveWorkoutSyncProvider,
} from '../../features/workouts/ActiveWorkoutSync';

const NotificationsPanel = lazy(() =>
  import('../../features/account/NotificationsPanel').then((module) => ({
    default: module.NotificationsPanel,
  })),
);
const AccountPrivacy = lazy(() =>
  import('../../features/account/AccountPrivacy').then((module) => ({
    default: module.AccountPrivacy,
  })),
);
const Diary = lazy(() =>
  import('../../features/diary/Diary').then((module) => ({ default: module.Diary })),
);
const ExerciseCatalog = lazy(() =>
  import('../../features/exercises/ExerciseCatalog').then((module) => ({
    default: module.ExerciseCatalog,
  })),
);
const NutritionPage = lazy(() =>
  import('../../features/nutrition/NutritionPage').then((module) => ({
    default: module.NutritionPage,
  })),
);
const ExactTrainerFeedback = lazy(() =>
  import('../../features/profile/TrainerFeedback').then((module) => ({
    default: module.ExactTrainerFeedback,
  })),
);
const CoachInvites = lazy(() =>
  import('../../features/profile/CoachInvites').then((module) => ({
    default: module.CoachInvites,
  })),
);
const TrainerCapabilityCard = lazy(() =>
  import('../../features/profile/TrainerCapabilityCard').then((module) => ({
    default: module.TrainerCapabilityCard,
  })),
);
const ProfileForm = lazy(() =>
  import('../../features/profile/ProfileForm').then((module) => ({
    default: module.ProfileForm,
  })),
);
const EquipmentProfilesWorkspace = lazy(() =>
  import('../../features/equipment/EquipmentProfiles').then((module) => ({
    default: module.EquipmentProfilesWorkspace,
  })),
);
const ProgramBuilder = lazy(() =>
  import('../../features/programs/ProgramBuilder').then((module) => ({
    default: module.ProgramBuilder,
  })),
);
const HistoricalProgramWorkout = lazy(() =>
  import('../../features/programs/HistoricalProgramWorkout').then((module) => ({
    default: module.HistoricalProgramWorkout,
  })),
);
const TemplatesList = lazy(() =>
  import('../../features/programs/TemplatesList').then((module) => ({
    default: module.TemplatesList,
  })),
);
const ProgressExperience = lazy(() =>
  import('../../features/workouts/ProgressExperience').then((module) => ({
    default: module.ProgressExperience,
  })),
);
const SchedulePanel = lazy(() =>
  import('../../features/workouts/ProgressSchedule').then((module) => ({
    default: module.SchedulePanel,
  })),
);
const WeeklyCheckInCard = lazy(() =>
  import('../../features/workouts/WeeklyCheckInCard').then((module) => ({
    default: module.WeeklyCheckInCard,
  })),
);
const AssignedCheckInTemplates = lazy(() =>
  import('../../features/workouts/AssignedCheckInTemplates').then((module) => ({
    default: module.AssignedCheckInTemplates,
  })),
);
const WorkoutHistory = lazy(() =>
  import('../../features/workouts/WorkoutHistory').then((module) => ({
    default: module.WorkoutHistory,
  })),
);

const sections: ReadonlyArray<AppSection> = [
  'today',
  'progress',
  'programs',
  'catalog',
  'nutrition',
  'profile',
];
const sectionHero: Partial<Record<AppSection, { title: string; description: string }>> = {
  profile: {
    title: 'Профиль и настройки',
    description: 'Личные данные, связи, уведомления и безопасность аккаунта.',
  },
  programs: {
    title: 'План',
    description: 'Активная программа, ближайшие тренировки и управление планом.',
  },
};

const PROFILE_HASH_TARGETS = new Set([
  'profile-personal',
  'profile-fitness',
  'profile-trainer',
  'profile-notifications',
  'profile-security',
]);

function requestedSection(search: string): AppSection | null {
  const params = new URLSearchParams(search);
  const section = params.get('section');
  if (section && sections.includes(section as AppSection)) return section as AppSection;
  return requestedWorkoutFeedback(search) ? 'progress' : null;
}

function requestedExerciseSlug(search: string): string | null {
  const values = new URLSearchParams(search).getAll('exercise_slug');
  const value = values.length === 1 ? values[0] : undefined;
  return value && value.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? value : null;
}

function requestedNutritionDate(search: string): string | undefined {
  const value = new URLSearchParams(search).get('date');
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

type NutritionMealType = 'breakfast' | 'lunch' | 'dinner' | 'snacks';

function requestedNutritionMeal(search: string): NutritionMealType | undefined {
  const value = new URLSearchParams(search).get('meal');
  return value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snacks'
    ? value
    : undefined;
}

function requestedHydrationQuick(search: string): boolean {
  return new URLSearchParams(search).get('hydration') === 'quick';
}

function requestedNutritionQuickAdd(search: string): boolean {
  return new URLSearchParams(search).get('quick_add') === 'food';
}

function requestedWellbeingDate(search: string): string | undefined {
  const value = new URLSearchParams(search).get('wellbeing_date');
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function requestedProgramStart(
  search: string,
): 'create' | 'templates' | 'generator' | 'match' | 'import' | null {
  const value = new URLSearchParams(search).get('start');
  if (value === 'match' || value === 'import')
    return new URLSearchParams(search).getAll('start').length === 1 ? value : null;
  return value === 'create' || value === 'templates' || value === 'generator' ? value : null;
}

function requestedProgramView(search: string): 'summary' | 'manage' {
  return new URLSearchParams(search).get('view') === 'manage' ? 'manage' : 'summary';
}

function requestedMeasurementsFocus(search: string): boolean {
  return new URLSearchParams(search).get('focus') === 'measurements';
}

function requestedProgressReturn(search: string): string | undefined {
  const value = new URLSearchParams(search).get('return_to');
  if (!value) return undefined;
  try {
    const parsed = new URL(value, window.location.origin);
    return parsed.origin === window.location.origin &&
      parsed.pathname === '/app' &&
      parsed.searchParams.get('section') === 'progress'
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : undefined;
  } catch {
    return undefined;
  }
}

function requestedWorkoutFeedback(search: string): {
  workoutId: number;
  commentId: number | null;
  workoutExerciseId: number | null;
} | null {
  const params = new URLSearchParams(search);
  const workoutId = positiveIntegerParam(params, 'workout_id');
  if (!workoutId) return null;
  return {
    workoutId,
    commentId: positiveIntegerParam(params, 'comment_id'),
    workoutExerciseId: positiveIntegerParam(params, 'workout_exercise_id'),
  };
}

function requestedHistoricalProgramWorkout(search: string): {
  programId: number;
  revisionNumber: number;
  workoutId: number;
} | null {
  const params = new URLSearchParams(search);
  const workoutId = positiveIntegerParam(params, 'workout_id');
  const programId = positiveIntegerParam(params, 'program_history');
  const revisionNumber = positiveIntegerParam(params, 'program_revision');
  return workoutId && programId && revisionNumber ? { workoutId, programId, revisionNumber } : null;
}

function launchInviteToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const startParam =
    window.Telegram?.WebApp?.initDataUnsafe?.start_param ||
    params.get('tgWebAppStartParam') ||
    params.get('startapp');
  return startParam?.startsWith('trainer_') ? startParam.slice('trainer_'.length) : null;
}

function revealDetails(details: HTMLDetailsElement | null) {
  if (!details || details.open) return;
  const summary = details.querySelector('summary');
  if (summary instanceof HTMLElement) summary.click();
}

export default function MiniAppPage({
  demo,
  renderShell = true,
  sectionOverride,
}: {
  demo?: DemoAppShellConfig;
  renderShell?: boolean;
  sectionOverride?: AppSection;
} = {}) {
  const { user, reloadUser } = useAuth();
  const runtime = useRuntime();
  useExerciseNoteSync(user?.id, runtime.kind === 'production');
  const capabilities = useRuntimeCapabilities();
  const { hash, navigate, search, beforeNavigate } = useNavigation();
  const { toast } = useFeedback();
  const [initialInviteToken] = useState(launchInviteToken);
  const [fallbackSection] = useState<AppSection>(() => {
    const requested = requestedSection(window.location.search);
    if (requested) return requested;
    const params = new URLSearchParams(window.location.search);
    return initialInviteToken || params.has('auth_linked') || params.has('auth_error')
      ? 'profile'
      : 'today';
  });
  const section = sectionOverride ?? requestedSection(search) ?? fallbackSection;
  const equipmentProfilesView =
    section === 'profile' &&
    capabilities.canMutateProfile &&
    new URLSearchParams(search).get('view') === 'equipment';
  const exerciseSlug = section === 'catalog' ? requestedExerciseSlug(search) : null;
  const aiCoachStatus = useAiCoachStatus(section === 'profile');
  const nutritionDate = requestedNutritionDate(search);
  const nutritionMeal = requestedNutritionMeal(search);
  const nutritionQuickAdd = requestedNutritionQuickAdd(search);
  const nutritionHydrationOpen = requestedHydrationQuick(search);
  const userContextKey = `${runtime.kind}:${user?.id ?? ''}`;
  const scrollMemory = useRef<{
    owner: string;
    positions: Partial<Record<'progress' | 'nutrition', number>>;
  }>({ owner: userContextKey, positions: {} });
  const pendingScroll = useRef<{
    owner: string;
    section: 'progress' | 'nutrition';
    top: number;
  } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingScroll.current;
    if (!pending || pending.owner !== userContextKey || pending.section !== section) return;
    const targetTop = pending.top;
    pendingScroll.current = null;
    let finished = false;
    let frame = 0;
    let timer = 0;
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => restore());
    function stop() {
      if (finished) return;
      finished = true;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('wheel', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('keydown', stop);
    }
    function restore(force = false) {
      if (finished) return;
      const available = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (!force && available < targetTop) return;
      window.scrollTo({ top: targetTop, behavior: 'instant' });
      stop();
    }
    observer?.observe(document.documentElement);
    window.addEventListener('wheel', stop, { passive: true });
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('pointerdown', stop, { passive: true });
    window.addEventListener('keydown', stop);
    frame = window.requestAnimationFrame(() => restore());
    timer = window.setTimeout(() => restore(true), 2500);
    return stop;
  }, [section, userContextKey]);
  const [nutritionDateCache, setNutritionDateCache] = useState<{
    owner: string;
    date: string;
  } | null>(null);
  const rememberNutritionDate = useCallback(
    (date: string) => {
      setNutritionDateCache((current) =>
        current?.owner === userContextKey && current.date === date
          ? current
          : { owner: userContextKey, date },
      );
    },
    [userContextKey],
  );
  const restoredNutritionDate =
    nutritionDateCache?.owner === userContextKey ? nutritionDateCache.date : undefined;
  const [nutritionMealExpansion, setNutritionMealExpansion] = useState<{
    owner: string;
    value: Partial<Record<MealType, boolean>>;
  } | null>(null);
  const [targetsDraftCache, setTargetsDraftCache] = useState<{
    owner: string;
    drafts: Record<string, NutritionTargetsDraft | undefined>;
  } | null>(null);
  const rememberTargetsDraft = useCallback(
    (mode: 'settings' | 'override', date: string, draft: NutritionTargetsDraft | null) => {
      setTargetsDraftCache((current) => ({
        owner: userContextKey,
        drafts: {
          ...(current?.owner === userContextKey ? current.drafts : {}),
          [`${mode}:${date}`]: draft ?? undefined,
        },
      }));
    },
    [userContextKey],
  );
  const reportHandoffId =
    section === 'progress'
      ? positiveIntegerParam(new URLSearchParams(search), 'report_handoff_id')
      : null;
  const sectionMotion = useSemanticMotion<HTMLDivElement>(section, {
    animateInitial: section === 'progress',
  });
  const analyticsSurface = productEventSurface();
  const requestedFeedback = requestedWorkoutFeedback(search);
  const historicalProgramWorkout = requestedHistoricalProgramWorkout(search);
  const workoutReturnPath = requestedFeedback ? focusedContextReturn(search) : null;
  const focusWeeklyReview = new URLSearchParams(search).get('weekly_review') === '1';
  const focusDailyWellbeing = new URLSearchParams(search).get('wellbeing') === '1';
  const focusCardio = new URLSearchParams(search).get('cardio') === '1';
  const focusMeasurements = requestedMeasurementsFocus(search);
  const exitQuickMeasurement = useQuickAddReturn('/app?section=progress');
  const exitQuickWellbeing = useQuickAddReturn('/app?section=today');
  const progressView = parseProgressView(search, window.location.hash);
  const [progressContext, setProgressContext] = useState<{
    owner: string;
    destination: string;
  } | null>(null);
  const [progressDraft, setProgressDraft] = useState<{
    owner: string;
    dateFrom: string;
    dateTo: string;
  } | null>(null);
  const currentProgressDestination = (() => {
    if (section !== 'progress') return undefined;
    const selection = parseProgressSelection(search);
    const params = new URLSearchParams({ section: 'progress' });
    params.set(
      'progress_period',
      selection.kind === 'preset' ? `days_${selection.days}` : 'custom',
    );
    if (selection.kind === 'custom') {
      params.set('progress_from', selection.dateFrom);
      params.set('progress_to', selection.dateTo);
    }
    if (progressView !== 'overview') params.set('progress_view', progressView);
    return `/app?${params.toString()}`;
  })();
  useEffect(
    () =>
      beforeNavigate((to) => {
        const url = new URL(to, window.location.origin);
        const destination = url.pathname === '/app' ? requestedSection(url.search) : null;
        if (destination === section) return;
        if (scrollMemory.current.owner !== userContextKey)
          scrollMemory.current = { owner: userContextKey, positions: {} };
        if (section === 'progress') scrollMemory.current.positions.progress = window.scrollY;
        if (section === 'nutrition') scrollMemory.current.positions.nutrition = window.scrollY;
        const ordinaryKeys =
          destination === 'progress'
            ? new Set([
                'section',
                'progress_period',
                'progress_from',
                'progress_to',
                'progress_view',
              ])
            : new Set(['section']);
        const ordinaryDestination =
          !url.hash && [...url.searchParams.keys()].every((key) => ordinaryKeys.has(key));
        if ((destination === 'progress' || destination === 'nutrition') && ordinaryDestination) {
          const top =
            destination === 'progress'
              ? scrollMemory.current.positions.progress
              : scrollMemory.current.positions.nutrition;
          pendingScroll.current =
            top === undefined ? null : { owner: userContextKey, section: destination, top };
        } else pendingScroll.current = null;
        if (currentProgressDestination)
          setProgressContext({ owner: userContextKey, destination: currentProgressDestination });
      }),
    [beforeNavigate, currentProgressDestination, section, userContextKey],
  );
  const dailyWellbeingDate = requestedWellbeingDate(search);
  const [focusedWorkout, setFocusedWorkout] = useState<{
    id: number;
    target: WorkoutNavigationTarget;
  } | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(initialInviteToken);
  const scheduleFocusId =
    requestedFeedback?.workoutId ??
    (focusedWorkout?.target === 'schedule' ? focusedWorkout.id : null);
  const historyFocusId =
    requestedFeedback?.workoutId ??
    (focusedWorkout?.target === 'history' ? focusedWorkout.id : null);

  useEffect(() => {
    if (reportHandoffId === null) return;
    const params = new URLSearchParams({ handoff_id: String(reportHandoffId) });
    if (
      new URLSearchParams(search).get('return_to') === '/app?section=profile#profile-notifications'
    ) {
      params.set('return_to', '/app?section=profile#profile-notifications');
    }
    navigate(`/app/report?${params}`, true);
  }, [navigate, reportHandoffId, search]);

  useEffect(() => {
    if (analyticsSurface === 'tma') {
      trackProductEvent({ name: 'tma_launched', surface: 'tma' }, { dedupe: 'session' });
    }
  }, [analyticsSurface]);

  useEffect(() => {
    if (section === 'today') {
      trackProductEvent({ name: 'today_viewed', surface: analyticsSurface }, { dedupe: 'session' });
    }
  }, [analyticsSurface, section]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawLinkedProvider = params.get('auth_linked');
    const linkedProvider = safeOAuthProvider(rawLinkedProvider);
    const authError = params.get('auth_error');
    const oauthProvider = safeOAuthProvider(params.get('oauth_provider'));
    if (!rawLinkedProvider && !authError) return;

    if (linkedProvider) {
      toast(`${providerLabel(linkedProvider)} привязан к аккаунту`);
    } else {
      const linkError = authError === 'conflict' ? 'oauth_link_conflict' : authError;
      toast(
        authRecoveryMessage(linkError, oauthProvider) ??
          'Не удалось связаться с сервисом авторизации',
        'error',
      );
    }

    params.delete('auth_linked');
    params.delete('auth_error');
    params.delete('oauth_provider');
    params.delete('next');
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, [toast]);
  const programStart = section === 'programs' ? requestedProgramStart(search) : null;
  const programHistoryId = positiveIntegerParam(new URLSearchParams(search), 'program_history');
  const programManagementOpen =
    section === 'programs' &&
    (requestedProgramView(search) === 'manage' ||
      programStart !== null ||
      programHistoryId !== null);
  const profileReadiness = programProfileReadiness(user?.profile);
  const profileFormKey = JSON.stringify([
    user?.profile?.full_name,
    user?.profile?.birth_date,
    user?.profile?.goal,
    user?.profile?.level,
    user?.profile?.height_cm,
    user?.profile?.weight_kg,
    user?.profile?.workouts_per_week,
    user?.profile?.cardio_trainings_per_week,
    user?.profile?.timezone,
  ]);
  const fromFeedback = useRef(false);
  useEffect(() => {
    const restoreCenter = fromFeedback.current && hash === '#profile-notifications';
    fromFeedback.current =
      section === 'profile' && feedbackRoute(search)?.back === notificationCenter;
    if (section !== 'profile') return;
    const targetId = hash.slice(1);
    if (targetId === 'profile-ai-coach') {
      navigate('/app?section=profile', true);
      return;
    }
    if (!PROFILE_HASH_TARGETS.has(targetId)) return;
    const revealHashTarget = () => {
      const target = document.getElementById(targetId);
      if (!target) return false;
      const details =
        target instanceof HTMLDetailsElement ? target : target?.closest('details.card-disclosure');
      revealDetails(details instanceof HTMLDetailsElement ? details : null);
      if (restoreCenter) {
        const center = target.querySelector<HTMLDetailsElement>('details.notification-center');
        const summary = center?.querySelector('summary');
        if (!center || !summary) return false;
        revealDetails(center);
        summary.focus({ preventScroll: true });
        summary.scrollIntoView({ block: 'start' });
      } else {
        target.scrollIntoView({ block: 'start' });
      }
      return true;
    };

    if (revealHashTarget()) return;

    const observer = new MutationObserver(() => {
      if (revealHashTarget()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [hash, navigate, search, section]);

  const selectedFeedback = section === 'profile' ? feedbackRoute(search) : null;
  const showSectionHero =
    !selectedFeedback &&
    !['today', 'progress', 'nutrition', 'catalog'].includes(section) &&
    !equipmentProfilesView;
  const showProfileSettings = section === 'profile' && !equipmentProfilesView && !selectedFeedback;
  const heroTitle =
    sectionHero[section]?.title ?? (user?.profile?.full_name || user?.first_name || 'Мой фитнес');
  const heroDescription =
    sectionHero[section]?.description ?? 'Тренировки, питание и прогресс в одном месте.';
  const content = (
    <div
      className={`page-stack app-section app-section--${section} app-section--design-v2`}
      id={sectionMotion.elementId}
      data-motion-phase={section === 'progress' ? sectionMotion.motionPhase : 'idle'}
      data-motion-revision={sectionMotion.motionRevision}
      data-motion-surface={section === 'progress' ? 'progress' : undefined}
      onAnimationEnd={sectionMotion.onMotionAnimationEnd}
    >
      {user &&
        runtime.kind !== 'demo' &&
        section === 'today' &&
        !focusCardio &&
        !focusDailyWellbeing &&
        user.app_focus === 'pending' && <AppFocus key={user.id} user={user} settings={false} />}
      {section !== 'today' && <ActiveWorkoutSyncNotice />}
      {showSectionHero && programStart !== 'match' && (
        <header className="card hero-card">
          <div>
            <span className="eyebrow app-section__standard-eyebrow">Your Fitness Coach</span>
            {(section === 'programs' || section === 'profile') && (
              <span className="eyebrow app-section__desktop-eyebrow">
                {section === 'programs' ? 'План тренировок' : 'Аккаунт'}
              </span>
            )}
            <h1>{heroTitle}</h1>
            <p className="muted">{heroDescription}</p>
          </div>
          {section === 'programs' && (
            <AppLink className="secondary plan-exercises" to="/app?section=catalog">
              <Icon name="nav-exercise-catalog" size={20} />
              Упражнения
            </AppLink>
          )}
        </header>
      )}
      {capabilities.canMutatePrograms && (section === 'programs' || section === 'catalog') && (
        <TelegramLinkPrompt />
      )}
      <section className="page-stack">
        <Suspense
          fallback={
            <p className="muted" role="status">
              Загружаем раздел…
            </p>
          }
        >
          {section === 'today' && (
            <TodayDashboard
              initialCardioOpen={focusCardio}
              initialWellbeingDate={dailyWellbeingDate}
              initialWellbeingOpen={focusDailyWellbeing}
              onWellbeingExit={exitQuickWellbeing}
            />
          )}
          {section === 'progress' && (
            <>
              {workoutReturnPath?.includes('section=programs') && (
                <AppLink className="program-history-return" to={workoutReturnPath}>
                  К истории программы
                </AppLink>
              )}
              {historicalProgramWorkout && (
                <HistoricalProgramWorkout {...historicalProgramWorkout} />
              )}
              <div className="stack progress-workout-stack">
                <ProgressExperience
                  personal={
                    runtime.kind === 'production' &&
                    user?.personal_progress === true &&
                    capabilities.canMutateProgress &&
                    !historicalProgramWorkout
                  }
                  key={userContextKey}
                  initialCustomDraft={
                    progressDraft?.owner === userContextKey ? progressDraft : null
                  }
                  onCustomDraftChange={(draft) =>
                    setProgressDraft(draft ? { owner: userContextKey, ...draft } : null)
                  }
                  canExport={capabilities.canExport}
                  focusMeasurements={focusMeasurements}
                  progressView={progressView}
                  timeZone={user?.profile?.timezone}
                  measurementDiary={
                    <Diary
                      embedded
                      onExit={focusMeasurements ? exitQuickMeasurement : undefined}
                      onSaved={async () => void (await reloadUser())}
                      readOnly={!capabilities.canMutateProgress}
                    />
                  }
                  detailContent={
                    progressView === 'wellbeing' ? (
                      <>
                        {!capabilities.canMutateProgress && (
                          <p className="muted demo-capability-notice" role="status">
                            Проверка самочувствия доступна после входа. В демо показана
                            production-поверхность без отправки персональных ответов.
                          </p>
                        )}
                        <fieldset
                          className="demo-capability-fieldset"
                          disabled={!capabilities.canMutateProgress}
                        >
                          <WeeklyCheckInCard
                            autoFocus={focusWeeklyReview}
                            compact
                            userId={user?.id ?? 'anonymous'}
                          />
                          <details className="progress-secondary-disclosure">
                            <summary className="yfc-disclosure-summary">
                              Дополнительные проверки
                              <DisclosureIcon />
                            </summary>
                            <AssignedCheckInTemplates readOnly={!capabilities.canMutateProgress} />
                          </details>
                        </fieldset>
                      </>
                    ) : progressView === 'history' ? (
                      <WorkoutHistory
                        compact
                        userId={user?.id}
                        readOnly={!capabilities.canMutateProgress}
                        timeZone={user?.profile?.timezone}
                        focusedWorkoutId={historicalProgramWorkout ? null : historyFocusId}
                        focusedCommentId={requestedFeedback?.commentId}
                        focusedExerciseId={requestedFeedback?.workoutExerciseId}
                        onWorkoutSelect={(id, target) => setFocusedWorkout({ id, target })}
                      />
                    ) : null
                  }
                />
              </div>
            </>
          )}
          {section === 'programs' && (
            <>
              <fieldset
                className="demo-capability-fieldset"
                disabled={!capabilities.canMutatePrograms}
              >
                <div className="programs-content">
                  {!capabilities.canMutatePrograms && (
                    <p className="muted demo-capability-notice">
                      Управление программой недоступно в демо-режиме. Просмотр использует ту же
                      интерфейс приложения.
                    </p>
                  )}
                  {programManagementOpen ? (
                    <TemplatesList
                      matching={
                        programStart === 'match' &&
                        capabilities.canMutatePrograms &&
                        capabilities.canMutateProfile
                      }
                      defaultLibraryOpen={programStart === 'templates'}
                      mode="full"
                      readOnly={!capabilities.canMutatePrograms}
                    >
                      <ProgramBuilder
                        defaultOpen={programStart === 'create'}
                        publicExerciseSlug={
                          programStart === 'create' && capabilities.canMutatePrograms
                            ? requestedExerciseSlug(search)
                            : null
                        }
                      />
                    </TemplatesList>
                  ) : (
                    <>
                      <TemplatesList mode="summary" readOnly={!capabilities.canMutatePrograms} />
                      <SchedulePanel
                        hasActiveProgram={user?.has_active_program}
                        readOnly={!capabilities.canMutatePrograms}
                        focusedCommentId={requestedFeedback?.commentId}
                        focusedExerciseId={requestedFeedback?.workoutExerciseId}
                        focusedWorkoutId={scheduleFocusId}
                        timeZone={user?.profile?.timezone}
                      />
                    </>
                  )}
                </div>
              </fieldset>
              <AiCoachContextualEntry context={{ surface: 'program' }} entryPoint="program" />
            </>
          )}
          {section === 'catalog' && (
            <ExerciseCatalog
              canCreate={capabilities.canCreateCatalog}
              initialExerciseSlug={exerciseSlug}
            />
          )}
          {section === 'nutrition' && (
            <NutritionPage
              key={JSON.stringify([
                userContextKey,
                nutritionDate,
                nutritionMeal,
                nutritionQuickAdd,
              ])}
              initial={user?.profile?.kbju}
              initialDate={nutritionDate ?? restoredNutritionDate}
              onSelectedDateChange={rememberNutritionDate}
              initialMealExpansion={
                nutritionMealExpansion?.owner === userContextKey
                  ? nutritionMealExpansion.value
                  : undefined
              }
              onMealExpansionChange={(value) =>
                setNutritionMealExpansion({ owner: userContextKey, value })
              }
              initialTargetsDraft={
                targetsDraftCache?.owner === userContextKey ? targetsDraftCache.drafts : undefined
              }
              onTargetsDraftChange={rememberTargetsDraft}
              initialFoodQuickAdd={nutritionQuickAdd}
              initialMealType={nutritionMeal}
              initialHydrationOpen={nutritionHydrationOpen}
              demoSafeMode={runtime.kind === 'demo'}
              publicCalculatorHandoff={new URLSearchParams(search).get('public_kbju') === '1'}
              readOnlyEntries={!capabilities.canMutateNutritionEntries}
              readOnlyTargets={!capabilities.canMutateProfile}
              returnPath={requestedProgressReturn(search)}
              timeZone={user?.profile?.timezone}
              onSaved={async () => void (await reloadUser())}
            />
          )}
          {equipmentProfilesView && (
            <fieldset className="profile-settings-fieldset" disabled={runtime.kind === 'demo'}>
              <EquipmentProfilesWorkspace />
            </fieldset>
          )}
          {selectedFeedback && user && runtime.kind !== 'demo' && (
            <ExactTrainerFeedback
              key={user.id + ':' + selectedFeedback.id}
              userId={user.id}
              {...selectedFeedback}
            />
          )}
          {showProfileSettings && (
            <fieldset className="profile-settings-fieldset" disabled={runtime.kind === 'demo'}>
              <div className="profile-settings">
                {runtime.kind === 'demo' && (
                  <p className="muted demo-capability-notice" role="status">
                    Изменение профиля, уведомлений и настроек аккаунта доступно после входа. В демо
                    доступен только просмотр.
                  </p>
                )}
                {!profileReadiness.isComplete && (
                  <section className="profile-status-shell" aria-labelledby="profile-status-title">
                    <div className="profile-status-shell__copy">
                      <span className="eyebrow">Основа рекомендаций</span>
                      <h2 id="profile-status-title">Профиль стоит дополнить</h2>
                      <p>
                        Цель, уровень и число силовых тренировок в неделю помогают предложить
                        подходящую программу.
                      </p>
                    </div>
                    <div className="profile-status-shell__value">
                      <span>Заполнено</span>
                      <strong>
                        {profileReadiness.completed} из {profileReadiness.total}
                      </strong>
                      <Badge tone="warning">Нужны данные</Badge>
                    </div>
                  </section>
                )}

                <ProfileForm key={profileFormKey}>
                  {user && runtime.kind !== 'demo' && (
                    <AppFocus key={user.id} user={user} settings />
                  )}
                </ProfileForm>
                <Card
                  className="profile-settings-group"
                  defaultOpen={Boolean(inviteToken) || hash === '#profile-trainer'}
                  family="neutral"
                  id="profile-trainer"
                  title={
                    <>
                      <Icon name="nav-coach" size={20} /> Тренер и приглашения
                    </>
                  }
                  description="Управляйте текущим тренером или включите собственный режим тренера."
                >
                  <CoachInvites
                    initialToken={inviteToken}
                    onInitialTokenHandled={() => setInviteToken(null)}
                  />
                  <TrainerCapabilityCard />
                </Card>
                {aiCoachStatus.data?.ui_enabled && (
                  <AiCoachSettingsCard
                    defaultOpen={window.location.hash === '#profile-ai-coach'}
                    status={aiCoachStatus.data}
                  />
                )}
                <Card
                  className="profile-settings-group"
                  family="neutral"
                  id="profile-notifications"
                  defaultOpen={window.location.hash === '#profile-notifications'}
                  title={
                    <>
                      <Icon name="nav-today" size={20} /> Уведомления
                    </>
                  }
                  description="Выберите полезные напоминания и время их отправки."
                >
                  <NotificationsPanel
                    onNavigate={(destination) => {
                      setFocusedWorkout(null);
                      navigate(destination);
                    }}
                  />
                </Card>
                <Card
                  className="profile-settings-group profile-settings-group--security"
                  family="neutral"
                  id="profile-security"
                  title={
                    <>
                      <Icon name="account-security" size={20} /> Доступ и безопасность
                    </>
                  }
                  description="Способы входа, копия ваших данных и действия с аккаунтом."
                >
                  <AccountPrivacy />
                </Card>
              </div>
            </fieldset>
          )}
        </Suspense>
      </section>
    </div>
  );
  return (
    <ActiveWorkoutSyncProvider userId={user?.id} enabled={runtime.kind === 'production'}>
      {renderShell ? (
        <AppShell
          demo={demo}
          section={section}
          progressDestination={
            currentProgressDestination ??
            (progressContext?.owner === userContextKey ? progressContext.destination : undefined)
          }
        >
          {content}
        </AppShell>
      ) : (
        content
      )}
    </ActiveWorkoutSyncProvider>
  );
}
