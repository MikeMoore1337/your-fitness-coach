import { useState, useLayoutEffect, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { User } from '../../shared/api/types';
import { Icon } from '../../shared/ui/Icon';
import { AppLink } from '../../shared/navigation/router';
import {
  goals,
  levels,
  label,
  preferences,
  preferencePatch,
  type Answers,
  type Preference,
} from './programDiscoveryFacts';

function isGoal(
  item: (typeof goals)[number] | (typeof levels)[number],
): item is (typeof goals)[number] {
  return 'icon' in item;
}

const titles = { goal: 'Цель', level: 'Уровень', workouts_per_week: 'Тренировок в неделю' };

// Keep unfinished choices with this browser history entry, never in the URL or in a saved profile.
function remember(userId: number, answers?: Answers) {
  const state = { ...window.history.state };
  if (answers) state.programAnswers = { userId, answers };
  else delete state.programAnswers;
  window.history.replaceState(state, '');
}

export function ProgramPreferences({
  user,
  reloadUser,
  edit,
  onDone,
  onCancel,
}: {
  user: User;
  reloadUser: () => Promise<User | null>;
  edit?: Preference;
  onDone: () => void;
  onCancel: () => void;
}) {
  const profile = user.profile;
  const [answers, setAnswers] = useState<Answers>(() => {
    const saved = window.history.state?.programAnswers;
    const pending: Answers =
      saved?.userId === user.id && saved.answers ? preferencePatch(profile, saved.answers) : {};
    for (const key of preferences) if (profile?.[key]) delete pending[key];
    return pending;
  });
  const [editing, setEditing] = useState(edit);
  const current = { ...profile, ...answers };
  const step = editing ?? preferences.find((key) => !current[key]);
  const done = preferences.filter((key) => current[key] && key !== step);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [step]);
  const patch = preferencePatch(profile, answers);
  const save = useMutation({
    mutationFn: async () => {
      if (!Object.keys(patch).length) return;
      const latest = await reloadUser();
      if (
        !latest ||
        latest.id !== user.id ||
        preferences.some((key) => patch[key] && latest.profile?.[key] !== profile?.[key])
      ) {
        throw new Error('Профиль изменился. Проверьте ответы перед сохранением.');
      }
      await api<User>('/api/v1/me/profile', { method: 'PATCH', body: patch });
      const updated = await reloadUser();
      if (
        !updated ||
        updated.id !== user.id ||
        preferences.some((key) => patch[key] && updated.profile?.[key] !== patch[key])
      )
        throw new Error('Не удалось проверить сохранение. Попробуйте ещё раз.');
    },
    onSuccess: () => {
      remember(user.id);
      onDone();
    },
  });
  function choose(answer: Answers) {
    const next = { ...answers, ...answer };
    setAnswers(next);
    remember(user.id, next);
    setEditing(undefined);
    save.reset();
  }
  return (
    <>
      <header className="discovery-head">
        <h1>Параметры программы</h1>
        <button
          type="button"
          className="secondary"
          disabled={save.isPending}
          onClick={() => {
            remember(user.id);
            onCancel();
          }}
        >
          Отмена
        </button>
      </header>
      <div className="discovery-pair">
        <section className="stack">
          {done.length > 0 && (
            <div className="discovery-picks">
              {done.map((key) => (
                <button
                  type="button"
                  key={key}
                  className="secondary"
                  disabled={save.isPending}
                  onClick={() => setEditing(key)}
                  aria-label={`Изменить. ${label(key, current[key])}`}
                >
                  {label(key, current[key])}
                  <Icon name="edit" size={16} />
                </button>
              ))}
            </div>
          )}
          <div className="discovery-steps" aria-hidden="true">
            {preferences.map((key) => (
              <span key={key} data-done={done.includes(key)} />
            ))}
          </div>
          <h2 tabIndex={-1} ref={heading} id="preference-heading">
            {step ? titles[step] : 'Проверьте ответы'}
          </h2>
          {step ? (
            <>
              <div
                className={`discovery-choices discovery-choices--${step}`}
                role="group"
                aria-labelledby="preference-heading"
              >
                {step === 'workouts_per_week'
                  ? Array.from({ length: 8 }, (_, index) => (
                      <button
                        type="button"
                        data-yfc-choice="compact"
                        className="secondary"
                        key={index}
                        aria-pressed={current[step] === index + 1}
                        onClick={() => choose({ workouts_per_week: index + 1 })}
                      >
                        {index + 1}
                      </button>
                    ))
                  : (step === 'goal' ? goals : levels).map((item) => (
                      <button
                        type="button"
                        data-yfc-choice="compact"
                        className="secondary"
                        key={item.value}
                        aria-pressed={current[step] === item.value}
                        onClick={() =>
                          choose(isGoal(item) ? { goal: item.value } : { level: item.value })
                        }
                      >
                        {isGoal(item) && <Icon name={item.icon} size={24} />}
                        <span>
                          {item.label}
                          <small>{item.hint}</small>
                        </span>
                        <Icon
                          name={current[step] === item.value ? 'check' : 'chevron-right'}
                          size={16}
                        />
                      </button>
                    ))}
              </div>
              <p className="muted">
                {step === 'workouts_per_week'
                  ? 'Только силовые тренировки. Дни недели выберете при запуске.'
                  : 'Выберите вариант, чтобы перейти дальше.'}
              </p>
              {editing && (
                <button type="button" className="secondary" onClick={() => setEditing(undefined)}>
                  Оставить как есть
                </button>
              )}
            </>
          ) : (
            <>
              <p>Запуск программы нужно будет подтвердить отдельно.</p>
              {save.error && <p role="alert">{save.error.message}</p>}
              <button type="button" disabled={save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? 'Сохраняем…' : 'Сохранить и подобрать'}
              </button>
            </>
          )}
        </section>
        <aside className="stack">
          <AppLink className="secondary" to="/app?section=catalog">
            Упражнения
          </AppLink>
          <AppLink className="secondary" to="/app?section=programs&start=create">
            <Icon name="edit" size={20} />
            Создать вручную
          </AppLink>
        </aside>
      </div>
    </>
  );
}
