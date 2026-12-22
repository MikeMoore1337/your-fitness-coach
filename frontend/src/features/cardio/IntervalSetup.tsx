import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { components } from '../../shared/api/schema';
import { api, ApiError } from '../../shared/api/client';
import { Button, DisclosureIcon, Input, Select } from '../../shared/ui/common';
import { snapshotTemplate } from './intervalStages';

export type Template = components['schemas']['CardioTemplate'];
type Library = components['schemas']['CardioLibrary'];
export const activities = {
  running: 'Бег',
  walking: 'Ходьба',
  cycling: 'Велосипед',
  stationary_bike: 'Велотренажёр',
  elliptical: 'Эллипс',
};
export const stageLabels = {
  warmup: 'Разминка',
  work: 'Работа',
  rest: 'Отдых',
  cooldown: 'Заминка',
};
export function duration(t: number) {
  return [Math.floor(t / 60), t % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
const initial: Template = {
  name: '',
  id: '',
  activity_type: 'running',
  rounds: 3,
  work: 30,
  rest: 15,
  warmup: 0,
  cooldown: 0,
  final_rest: true,
  favorite: false,
};
const endpoint = '/api/v1/workouts/cardio-templates';
function total(plan: Template) {
  try {
    return snapshotTemplate(plan).stages.reduce((a, b) => a + b, 0);
  } catch {
    return 0;
  }
}
export function IntervalSetup({
  open,
  setOpen,
  start,
  userId,
  requestId,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  start: (p: Template, s: boolean, v: boolean) => void;
  userId: number;
  requestId: () => string;
}) {
  const [screen, show] = useState<'setup' | 'list' | 'edit' | 'delete'>('setup');
  const [plan, set] = useState(initial);
  const [sound, beep] = useState(false),
    [vibrate, buzz] = useState(false);
  const [base, remember] = useState<Library>();
  const client = useQueryClient();
  const queryKey = ['cardio-templates', userId];
  const library = useQuery({ queryKey, queryFn: () => api<Library>(endpoint), retry: false });
  const save = useMutation({
    mutationFn: (body: Library) => api<Library>(endpoint, { method: 'PUT', body }),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      show('list');
      set(initial);
    },
  });
  const list = library.data?.templates ?? [];
  function edit(p: Template, remove = false) {
    save.reset();
    remember(library.data);
    set(p);
    show(remove ? 'delete' : 'edit');
  }
  function submit() {
    if (!base) return;
    const item = { ...plan, name: plan.name.trim(), id: plan.id || requestId() };
    const templates = base.templates.filter((t) => t.id !== plan.id);
    if (screen !== 'delete') templates.push(item);
    save.mutate({ revision: base.revision, templates });
  }
  function row(t: Template, compact = false) {
    return (
      <article key={t.id}>
        <h4>{t.name}</h4>
        <p>
          {t.favorite ? 'Избранное · ' : ''}
          {activities[t.activity_type]} · Кругов — {t.rounds} · {duration(total(t))}
        </p>
        <p>
          Работа {t.work} с / отдых {t.rest} с
        </p>
        <Button type="button" onClick={() => start(t, sound, vibrate)}>
          Начать занятие
        </Button>
        {!compact && (
          <footer>
            <Button type="button" variant="secondary" onClick={() => edit(t)}>
              Изменить
            </Button>
            <Button type="button" variant="secondary" onClick={() => edit(t, true)}>
              Удалить
            </Button>
          </footer>
        )}
      </article>
    );
  }
  const browse = (
    <Button
      type="button"
      variant="secondary"
      onClick={() => {
        setOpen(true);
        show('list');
      }}
    >
      Мои шаблоны
    </Button>
  );
  if (!open)
    return (
      <div className="interval-panel">
        {list
          .filter((t) => t.favorite)
          .slice(0, 1)
          .map((t) => row(t, true))}
        <footer>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              show('setup');
              setOpen(true);
            }}
          >
            Интервальное кардио
          </Button>
          {browse}
        </footer>
      </div>
    );
  function field(key: 'rounds' | 'work' | 'rest' | 'warmup' | 'cooldown', label: string) {
    return (
      <label>
        {label}
        <Input
          type="number"
          inputMode="numeric"
          min={key === 'warmup' || key === 'cooldown' ? 0 : 1}
          max={key === 'rounds' ? 50 : 3600}
          value={Number.isNaN(plan[key]) ? '' : plan[key]}
          onChange={(e) => set({ ...plan, [key]: e.target.valueAsNumber })}
        />
      </label>
    );
  }
  const editing = screen === 'edit';
  const sum = total(plan);
  return (
    <section className="cardio-form interval-panel" aria-label="Интервальное кардио">
      <h3>
        {screen === 'list'
          ? 'Мои шаблоны'
          : screen === 'delete'
            ? 'Удалить шаблон?'
            : editing
              ? plan.id
                ? 'Изменить шаблон'
                : 'Новый шаблон'
              : 'Интервалы'}
      </h3>
      {screen === 'list' ? (
        <>
          {library.isLoading ? (
            <p>Загружаем шаблоны…</p>
          ) : library.isError ? (
            <Button type="button" onClick={() => library.refetch()}>
              Повторить загрузку
            </Button>
          ) : list.length ? (
            list.map((t) => row(t))
          ) : (
            <p>Сохраните интервалы для быстрого старта.</p>
          )}
          <Button
            type="button"
            disabled={!library.data || list.length >= 100}
            onClick={() => edit(initial)}
          >
            Создать
          </Button>
        </>
      ) : screen === 'delete' ? (
        <>
          <p>{plan.name} · Завершённые занятия останутся в истории.</p>
          <Button type="button" disabled={save.isPending} onClick={submit}>
            Удалить
          </Button>
        </>
      ) : (
        <>
          <article>
            {editing && (
              <>
                <label>
                  Название
                  <Input
                    maxLength={80}
                    value={plan.name}
                    onChange={(e) => set({ ...plan, name: e.target.value })}
                  />
                </label>
                <label>
                  Избранное
                  <input
                    type="checkbox"
                    checked={plan.favorite}
                    onChange={(e) => set({ ...plan, favorite: e.target.checked })}
                  />
                </label>
              </>
            )}
            <label>
              Занятие
              <Select
                value={plan.activity_type}
                onChange={(e) =>
                  set({ ...plan, activity_type: e.target.value as Template['activity_type'] })
                }
              >
                {Object.entries(activities).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
            </label>
            {field('rounds', 'Круги')}
            {field('work', 'Работа, с')}
            {field('rest', 'Отдых, с')}
            <details>
              <summary className="yfc-disclosure-summary">
                <span>Этапы и сигналы</span>
                <DisclosureIcon />
              </summary>
              {field('warmup', 'Разминка, с')}
              {field('cooldown', 'Заминка, с')}
              <label>
                Отдых после последнего круга
                <input
                  type="checkbox"
                  checked={plan.final_rest}
                  onChange={(e) => set({ ...plan, final_rest: e.target.checked })}
                />
              </label>
              <label>
                Звук
                <input type="checkbox" checked={sound} onChange={(e) => beep(e.target.checked)} />
              </label>
              <label>
                Вибрация
                <input
                  type="checkbox"
                  disabled={!navigator.vibrate}
                  checked={vibrate}
                  onChange={(e) => buzz(e.target.checked)}
                />
              </label>
              <p>Сигналы действуют в открытом окне и зависят от устройства.</p>
            </details>
            <p>
              {sum
                ? 'Всего ' + duration(sum)
                : 'Проверьте круги и секунды. Не более 100 этапов и 10 часов.'}
            </p>
          </article>
          <Button
            type="button"
            disabled={!sum || save.isPending || (editing && !plan.name.trim())}
            onClick={() => (editing ? submit() : start(plan, sound, vibrate))}
          >
            {editing ? 'Сохранить' : 'Начать'}
          </Button>
          {!editing && (
            <footer>
              <Button
                type="button"
                variant="secondary"
                disabled={!library.data || !sum || list.length >= 100}
                onClick={() => edit(plan)}
              >
                В шаблоны
              </Button>
              {browse}
            </footer>
          )}
        </>
      )}
      {save.isError && screen !== 'list' && (
        <p role="alert">
          {save.error instanceof ApiError && save.error.status === 409
            ? 'Список изменился. Вернитесь к шаблонам и повторите изменение.'
            : 'Не удалось сохранить. Проверьте подключение и повторите.'}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        disabled={save.isPending}
        onClick={() => {
          if (editing || screen === 'delete') {
            if (save.isError) void library.refetch();
            save.reset();
            show('list');
          } else setOpen(false);
          set(initial);
        }}
      >
        Отмена
      </Button>
    </section>
  );
}
