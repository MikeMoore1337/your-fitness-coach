import { useState, useLayoutEffect, useRef, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type {
  Exercise,
  ProgramTemplate,
  ProgramRecommendationResponse,
  User,
  Workout,
} from '../../shared/api/types';
import { AppLink, useNavigation } from '../../shared/navigation/router';
import { Icon } from '../../shared/ui/Icon';
import { LoadingState, DisclosureIcon, ErrorState } from '../../shared/ui/common';
import { useEquipmentProfiles } from '../equipment/equipmentProfileState';
import { ExerciseMediaAsset } from '../exercises/ExerciseMediaAsset';
import { programProfileReadiness } from '../profile/programReadiness';
import { formatWeeks } from './programPreviewFacts';
import { ProgramPreferences } from './ProgramPreferences';
import {
  matchesPreferences,
  sessionsPerWeek,
  plannedWeeks,
  levels,
  programGoals,
  label,
  preferences,
  type Preference,
  templateRequirements,
} from './programDiscoveryFacts';
import './programDiscovery.css';

function frequency(item: ProgramTemplate) {
  const n = sessionsPerWeek(item);
  return n ? n + ' в неделю' : item.days.length + ' за цикл';
}
function Facts({ item }: { item: ProgramTemplate }) {
  return (
    <dl className="discovery-facts">
      <div>
        <dt>Уровень</dt>
        <dd>{label('level', item.level)}</dd>
      </div>
      <div>
        <dt>Тренировки</dt>
        <dd>{frequency(item)}</dd>
      </div>
      <div>
        <dt>При запуске</dt>
        <dd>{formatWeeks(plannedWeeks(item))}</dd>
      </div>
    </dl>
  );
}
export function shortTitle(item: ProgramTemplate) {
  return item.slug === 'bwf-recommended-routine'
    ? 'BWF · Тренировки с собственным весом'
    : item.title;
}

type Props = {
  user: User;
  reloadUser: () => Promise<User | null>;
  templates: ProgramTemplate[];
  active: ProgramTemplate | null;
  coachManaged: boolean;
  unknownOwner: boolean;
  preview: ProgramTemplate | null;
  checking: boolean;
  stale: boolean;
  onPreview: (item: ProgramTemplate | null) => void;
  onAssign: (item: ProgramTemplate) => void;
  onCopy: (item: ProgramTemplate) => void;
  onGuide: (item: { id: number; title: string }) => void;
};
export function ProgramDiscovery(props: Props) {
  const {
    user,
    reloadUser,
    templates,
    active,
    coachManaged,
    unknownOwner,
    preview,
    checking,
    stale,
    onPreview,
    onAssign,
    onCopy,
    onGuide,
  } = props;
  const { navigate } = useNavigation();
  const [edit, setEdit] = useState<Preference>();
  const [all, setAll] = useState(false);
  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState('');
  const [form, setForm] = useState(!programProfileReadiness(user.profile).isComplete);
  const profile = user.profile;
  const showForm = form || Boolean(edit);
  const { active: equipment, query: equipmentQuery } = useEquipmentProfiles(!showForm);
  const exercises = useQuery({
    queryKey: ['exercises'],
    queryFn: () => api<Exercise[]>('/api/v1/programs/exercises'),
    enabled: !showForm,
  });
  const index = useMemo(
    () => new Map(exercises.data?.map((row) => [row.id, row])),
    [exercises.data],
  );
  const today = useQuery({
    queryKey: ['workout', 'today'],
    queryFn: () => api<Workout>('/api/v1/workouts/today'),
    enabled: Boolean(active) && !showForm,
    retry: false,
  });
  const recommendation = useQuery({
    queryKey: [
      'templates',
      'recommendation',
      user.id,
      profile?.goal,
      profile?.level,
      profile?.workouts_per_week,
      profile?.training_preferences?.updated_at,
    ],
    queryFn: ({ signal }) =>
      api<ProgramRecommendationResponse>('/api/v1/programs/templates/recommendation', {
        method: 'POST',
        body: {},
        signal,
      }),
    enabled: !showForm && !all && programProfileReadiness(profile).isComplete,
    retry: false,
  });
  const title = useRef<HTMLHeadingElement>(null);
  const previous = useRef<{ y: number; id: number } | null>(null);
  useLayoutEffect(() => {
    if (showForm) return;
    if (!preview && previous.current) {
      const { id, y } = previous.current;
      document
        .querySelector<HTMLElement>('[data-preview-id="' + id + '"]')
        ?.focus({ preventScroll: true });
      window.scrollTo({ top: y, behavior: 'instant' });
      previous.current = null;
    } else {
      title.current?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [preview, showForm, all]);
  function open(item: ProgramTemplate) {
    previous.current = { id: item.id, y: window.scrollY };
    onPreview(item);
  }
  function change(key: Preference) {
    setAll(false);
    setEdit(key);
  }
  function showAll() {
    setGoal('');
    setLevel('');
    setAll(true);
  }
  const requirements = (item: ProgramTemplate) =>
    templateRequirements(item, profile, index, equipment);
  const library = templates.filter((item) => item.is_example);
  const suitable = library.filter(
    (item) => matchesPreferences(item, profile) && !requirements(item).blocked,
  );
  const service =
    recommendation.data?.status === 'recommended'
      ? recommendation.data.recommendation?.template
      : null;
  const serviceOptions = service
    ? [service, ...(recommendation.data?.alternatives ?? []).map((option) => option.template)]
    : [];
  const alternative = serviceOptions
    .map((option) => library.find((item) => item.id === option.id))
    .find((item) => item && !requirements(item).blocked);
  const first = suitable.find((item) => item.id === service?.id) ?? suitable[0];
  const example =
    !first && (library.find((item) => matchesPreferences(item, profile)) ?? library[0]);
  const facts = example && requirements(example);
  const other = library.filter(
    (item) =>
      (all || item.id !== first?.id) &&
      (!goal || item.goal === goal) &&
      (!level || item.level === level),
  );
  const isBusy = equipmentQuery.isLoading || exercises.isLoading;
  const warning = coachManaged
    ? 'Действует программа тренера. Доступен просмотр.'
    : unknownOwner
      ? 'Текущая программа сохранена. Данные назначения пока недоступны.'
      : active && today.isLoading
        ? 'Проверяем текущую тренировку…'
        : active && today.error && !(today.error instanceof ApiError && today.error.status === 404)
          ? 'Не удалось проверить текущую тренировку.'
          : today.data?.status === 'in_progress'
            ? 'Сначала завершите текущую тренировку.'
            : preview?.is_active_for_current_user
              ? 'Эта программа уже запущена.'
              : null;

  if (showForm)
    return (
      <div className="program-discovery">
        <ProgramPreferences
          user={user}
          reloadUser={reloadUser}
          edit={edit}
          onDone={() => {
            setForm(false);
            setEdit(undefined);
          }}
          onCancel={() => {
            if (form) navigate('/app?section=programs', true);
            else setEdit(undefined);
          }}
        />
      </div>
    );
  if (preview) {
    const info = requirements(preview);
    return (
      <div className="program-discovery">
        <header className="discovery-head">
          <button
            type="button"
            className="secondary"
            onClick={() => onPreview(null)}
            disabled={checking}
          >
            <Icon name="arrow-left" size={16} />К программам
          </button>
          <div>
            <h1 ref={title} tabIndex={-1}>
              {shortTitle(preview)}
            </h1>
            <p>{label('goal', preview.goal)}</p>
          </div>
        </header>
        <div className="discovery-pair">
          <div className="card stack">
            <Facts item={preview} />
            <p>
              Инвентарь · {info.equipment}. {info.note}
            </p>
            <p className="muted">
              {sessionsPerWeek(preview)
                ? 'Частота указана в программе.'
                : 'Частота в неделю не указана.'}{' '}
              Занятий в цикле — {preview.days.length}.
            </p>
            {[...info.differences, ...info.restrictions].map((reason, i) => (
              <p key={i}>{reason}</p>
            ))}
            {stale && <p role="status">Данные обновились. Проверьте состав и повторите выбор.</p>}
            {warning ? (
              <p role="status">{warning}</p>
            ) : (
              <button
                type="button"
                disabled={checking || !preview.days.length}
                onClick={() => onAssign(preview)}
              >
                {checking
                  ? 'Проверяем…'
                  : active
                    ? 'Настроить замену программы'
                    : 'Настроить запуск'}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => onCopy(preview)}>
              Настроить копию
            </button>
          </div>
          <section className="stack">
            <h2>Тренировки по дням</h2>
            {preview.days.map((day, i) => (
              <details key={day.id} open={i === 0}>
                <summary className="yfc-disclosure-summary">
                  {i + 1}. {day.title}
                  <DisclosureIcon />
                </summary>
                {day.exercises.map((row) => {
                  const item = index.get(row.exercise_id);
                  return (
                    <button
                      type="button"
                      className="discovery-link"
                      key={row.id}
                      onClick={() => onGuide({ id: row.exercise_id, title: row.exercise_title })}
                    >
                      <ExerciseMediaAsset
                        variant="thumbnail"
                        className="exercise-catalog-item__thumb"
                        alt=""
                        thumbnailUrl={item?.media_thumbnail_url}
                        thumbnailSources={item?.media_thumbnail_sources}
                      />
                      <span>
                        {row.exercise_title}
                        <small>
                          {row.metric_type === 'cardio'
                            ? (row.prescribed_duration_minutes ?? '—') + ' мин'
                            : row.prescribed_sets && row.prescribed_reps
                              ? row.prescribed_sets + ' подх. × ' + row.prescribed_reps
                              : 'Техника и детали'}
                        </small>
                      </span>
                      <Icon name="chevron-right" size={16} />
                    </button>
                  );
                })}
              </details>
            ))}
          </section>
        </div>
      </div>
    );
  }
  return (
    <div className="program-discovery">
      <header className="discovery-head">
        <h1 tabIndex={-1} ref={title}>
          {all ? 'Все программы' : 'Подбор программы'}
        </h1>
        <AppLink className="secondary" to="/app?section=catalog">
          <Icon name="nav-exercise-catalog" size={20} />
          Упражнения
        </AppLink>
      </header>
      {(active || unknownOwner) && (
        <p>{coachManaged ? 'Назначение тренера' : 'Личная программа'} остаётся в силе.</p>
      )}
      {!all && (
        <div className="discovery-pair">
          <section className="stack">
            {isBusy ? (
              <LoadingState />
            ) : first ? (
              <div className="card stack">
                <span className="eyebrow">Из библиотеки</span>
                <h2>{shortTitle(first)}</h2>
                <p>
                  Цель, уровень и частота совпадают. Ваша цель —{' '}
                  {label('goal', profile?.goal).toLocaleLowerCase('ru')}.
                </p>
                <Facts item={first} />
                <div>
                  <small>Первый день</small>
                  <strong>{first.days[0]?.title}</strong>
                </div>
                <p className="muted">
                  {requirements(first).equipment}. {requirements(first).note}
                </p>
                <button type="button" data-preview-id={first.id} onClick={() => open(first)}>
                  Посмотреть программу
                </button>
              </div>
            ) : (
              <div className="card stack">
                <h2>{library.length ? 'Точного совпадения нет' : 'Нет шаблонов для подбора'}</h2>
                {profile?.workouts_per_week === 8 && (
                  <p>Восьмидневный цикл не означает восемь тренировок в неделю.</p>
                )}
                {example && facts && (
                  <>
                    <strong>Например, «{shortTitle(example)}»</strong>
                    {facts.differences.map((reason) => (
                      <p key={reason}>{reason}</p>
                    ))}
                    {facts.restrictions.slice(0, 2).map((reason, i) => (
                      <p key={i}>{reason}</p>
                    ))}
                    {facts.unknown && <p>{facts.note}</p>}
                    {facts.missingEquipment && (
                      <AppLink className="secondary" to="/app?section=profile&view=equipment">
                        Проверить инвентарь
                      </AppLink>
                    )}
                    {example.id !== alternative?.id && (
                      <button
                        type="button"
                        data-preview-id={example.id}
                        onClick={() => open(example)}
                      >
                        Посмотреть условия программы
                      </button>
                    )}
                  </>
                )}
                {library.length > 0 && (
                  <button type="button" className="secondary" onClick={showAll}>
                    Показать все программы
                  </button>
                )}
              </div>
            )}
            {recommendation.isError && (
              <ErrorState
                message="Подбор сервиса временно недоступен. Вы можете посмотреть библиотеку."
                retry={() => void recommendation.refetch()}
              />
            )}
            {!isBusy && alternative && alternative.id !== first?.id && (
              <button
                type="button"
                data-preview-id={alternative.id}
                className="discovery-link"
                onClick={() => open(alternative)}
              >
                <Icon name="info" size={20} />
                <span>
                  Подбор сервиса · {alternative.title}
                  <small>
                    {alternative.goal !== profile?.goal
                      ? 'Другой акцент — ' +
                        label('goal', alternative.goal).toLocaleLowerCase('ru') +
                        '. '
                      : ''}
                    {label('level', alternative.level)} · {frequency(alternative)}
                  </small>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            )}
          </section>
          <aside className="stack">
            <h2>Ваши параметры</h2>
            <div className="discovery-picks">
              {preferences.map((key) => (
                <button type="button" key={key} className="secondary" onClick={() => change(key)}>
                  {label(key, profile?.[key])}
                  <Icon name="edit" size={16} />
                </button>
              ))}
            </div>
            <button type="button" className="secondary" onClick={showAll}>
              Все программы · {library.length}
            </button>
            <AppLink className="secondary" to="/app?section=programs&start=create">
              <Icon name="edit" size={20} />
              Создать вручную
            </AppLink>
          </aside>
        </div>
      )}
      <section className="stack">
        <h2>
          {all ? 'Библиотека' : 'Другие программы'} · {other.length}
        </h2>
        <div className="discovery-pair discovery-library">
          <aside className="stack">
            <label className="field">
              Цель
              <select value={goal} onChange={(event) => setGoal(event.target.value)}>
                <option value="">Все цели</option>
                {programGoals.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Уровень
              <select value={level} onChange={(event) => setLevel(event.target.value)}>
                <option value="">Все уровни</option>
                {levels.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            {all && (
              <button type="button" className="secondary" onClick={() => setAll(false)}>
                Подобрать по профилю
              </button>
            )}
          </aside>
          <div>
            {other.map((item) => (
              <button
                type="button"
                data-preview-id={item.id}
                className="discovery-link"
                key={item.id}
                onClick={() => open(item)}
              >
                <Icon name="exercise" size={20} />
                <span>
                  {item.title}
                  <small>
                    {label('goal', item.goal)} · {label('level', item.level)} · {frequency(item)}
                  </small>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            ))}
            {!library.length ? (
              <p>Программ пока нет</p>
            ) : (
              !other.length && (
                <button type="button" className="secondary" onClick={showAll}>
                  Сбросить фильтры
                </button>
              )
            )}
          </div>
        </div>
      </section>
      <AppLink className="secondary" to="/app?section=programs&start=templates">
        Мои программы и шаблоны
      </AppLink>
    </div>
  );
}
