import { lazy, Suspense, type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { quickWeightKey } from '../../shared/userScopedStorage';
import { api, ApiError } from '../../shared/api/client';
import type { CardioSession, CardioSessionCreate } from '../../shared/api/types';
import { dateInputValue, addCalendarDays, formatCalendarDate } from '../../shared/dateTime';
import { Button, Input, LoadingState } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { invalidateMeasurementMutation, queryKeys } from '../../shared/queryKeys';
import { hasDecimalScale, parseDecimalDraft } from '../../shared/numeric/decimalDraft';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';
import { useFavorite } from './useFavorite';
import { activityLabels, emptyDraft, payloadFromDraft } from './cardioDraft';
import './FastEntry.css';

const CardioSessionForm = lazy(() =>
  import('./CardioLogging').then((m) => ({ default: m.CardioSessionForm })),
);

type WeightDraft = { day: string; value: string; previous: number | null };

function isWeight(payload: WeightDraft | CardioSessionCreate): payload is WeightDraft {
  return 'previous' in payload;
}

function readWeight(key: string): WeightDraft | null {
  try {
    const draft: WeightDraft = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      draft &&
      typeof draft.day === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(draft.day) &&
      typeof draft.value === 'string' &&
      parseDecimalDraft(draft.value) !== null &&
      (draft.previous === null || Number.isFinite(draft.previous))
    )
      return draft;
  } catch {
    // Invalid or unavailable browser storage must not block online entry.
  }
  return null;
}

function duration(n: number) {
  const form = new Intl.PluralRules('ru').select(n);
  return n + ' ' + (form === 'one' ? 'минута' : form === 'few' ? 'минуты' : 'минут');
}

export function FastEntry({
  userId,
  today,
  timeZone,
  todayWeight,
  renderProgress,
}: {
  todayWeight?: number | null;
  renderProgress: (action: ReactNode) => ReactNode;
  userId: number;
  today: string;
  timeZone: string;
}) {
  const { favorite } = useFavorite(userId);
  const day = favorite?.date ?? today;
  const history = useQuery({
    enabled: !!favorite,
    queryKey: queryKeys.cardio.range(day, day),
    queryFn: () =>
      api<CardioSession[]>('/api/v1/workouts/cardio?date_from=' + day + '&date_to=' + day),
  });
  const source =
    favorite &&
    history.data?.find(
      (s) => s.id === favorite.id && s.status === 'completed' && !s.interval_seconds,
    );
  const [opened, setOpened] = useState<'weight' | CardioSession | null>(null);
  const [editing, setEditing] = useState(false);
  const weightKey = quickWeightKey(userId);
  const [draft, setDraft] = useState<WeightDraft | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const [previous, setPrevious] = useState<number | null>(null);
  function discard(saved: WeightDraft) {
    try {
      if (localStorage.getItem(weightKey) === JSON.stringify(saved))
        localStorage.removeItem(weightKey);
      setDraft(null);
      return true;
    } catch {
      setStorageFailed(true);
      return false;
    }
  }
  const [value, setValue] = useState('');
  const retryKey = [
    'favorite-cardio-attempt',
    userId,
    today,
    opened && opened !== 'weight' ? opened.id : null,
  ] as const;
  const { toast } = useFeedback();
  const client = useQueryClient();
  // Keep the original payload across dialog dismissal and navigation in this session.
  const { data: retry } = useQuery<CardioSessionCreate | null>({
    queryKey: retryKey,
    queryFn: () => null,
    enabled: false,
    gcTime: Infinity,
  });
  const save = useMutation({
    mutationFn: async (payload: WeightDraft | CardioSessionCreate) => {
      if (isWeight(payload)) {
        await api('/api/v1/workouts/diary', {
          method: 'POST',
          body: {
            measured_on: payload.day,
            weight_kg: parseDecimalDraft(payload.value),
            weight_guard: { owner_id: userId, previous_kg: payload.previous },
          },
        });
        discard(payload);
      } else {
        if (today !== dateInputValue(new Date(), timeZone))
          throw new Error('Дата изменилась. Обновите страницу.');
        await api('/api/v1/workouts/cardio', { method: 'POST', body: payload });
      }
    },
    onSuccess: async (_, payload) => {
      if (isWeight(payload)) await invalidateMeasurementMutation(client);
      else {
        client.setQueryData(retryKey, null);
        trackProductEvent({ name: 'cardio_logged', surface: productEventSurface() });
        await Promise.all([
          client.invalidateQueries({ queryKey: queryKeys.cardio.all }),
          client.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
        ]);
      }
      toast(isWeight(payload) ? 'Вес сохранён' : 'Кардио записано');
      setOpened(null);
      setValue('');
    },
  });
  const close = () => {
    if (!save.isPending && !editing) {
      setOpened(null);
      save.reset();
    }
  };
  const panel = useModalA11y<HTMLDivElement>(!!opened, close, '#fast-entry-title');
  const kg = parseDecimalDraft(value);
  const valid = kg !== null && kg >= 20 && kg <= 350 && hasDecimalScale(value, 2);
  return (
    <>
      {renderProgress(
        <button
          type="button"
          className="today-summary-card__action today-weight-action"
          aria-label={todayWeight == null ? '+ Вес' : 'Изменить вес'}
          aria-haspopup="dialog"
          onClick={() => {
            const pending = readWeight(weightKey);
            setDraft(pending);
            setPrevious(pending ? pending.previous : (todayWeight ?? null));
            setStorageFailed(false);
            setValue(
              pending?.value ?? (todayWeight == null ? '' : String(todayWeight).replace('.', ',')),
            );
            setOpened('weight');
          }}
        >
          {todayWeight == null ? (
            <>
              <Icon name="plus" size={16} /> Вес
            </>
          ) : (
            'Изменить'
          )}
        </button>,
      )}
      {source && (
        <div className="fast-entry-actions">
          <Button
            variant="secondary"
            onClick={() => {
              setOpened(source);
            }}
          >
            Любимое кардио
          </Button>
        </div>
      )}
      {opened &&
        createPortal(
          <div
            className="fast-entry-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              className="fast-entry-panel"
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby="fast-entry-title"
            >
              {opened === 'weight' ? (
                <>
                  <header>
                    <span>Быстрая запись</span>
                    <h2 id="fast-entry-title" tabIndex={-1}>
                      {draft ? 'Вес за ' + draft.day.split('-').reverse().join('.') : 'Вес сегодня'}
                    </h2>
                    <p>Утренний замер · кг</p>
                  </header>
                  <Input
                    aria-label="Вес, кг"
                    inputMode="decimal"
                    disabled={save.isPending}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  {storageFailed ? (
                    <p role="alert">
                      Не удалось обновить черновик на устройстве. Проверьте запись в дневнике.
                    </p>
                  ) : (
                    draft && (
                      <p role="status">
                        Черновик за {draft.day.split('-').reverse().join('.')}. Сохранение на
                        сервере не подтверждено.
                      </p>
                    )
                  )}
                  {value && !valid && (
                    <p role="alert">Введите от 20 до 350 кг, до двух знаков после запятой.</p>
                  )}
                  <Button
                    disabled={!valid || save.isPending}
                    onClick={() => {
                      if (!valid) return;
                      const pending = { day: draft?.day ?? today, value, previous };
                      setDraft(pending);
                      try {
                        localStorage.setItem(weightKey, JSON.stringify(pending));
                        setStorageFailed(false);
                      } catch {
                        setStorageFailed(true);
                      }
                      if (navigator.onLine) save.mutate(pending);
                    }}
                  >
                    Сохранить вес
                  </Button>
                  {draft && (
                    <Button
                      variant="secondary"
                      disabled={save.isPending}
                      onClick={() => {
                        if (discard(draft)) close();
                      }}
                    >
                      Удалить черновик
                    </Button>
                  )}
                </>
              ) : (
                <>
                  <header>
                    <span>Избранное</span>
                    <h2 id="fast-entry-title" tabIndex={-1}>
                      {opened.activity_type === 'stationary_bike'
                        ? 'Велотренажёр'
                        : activityLabels[opened.activity_type]}
                    </h2>
                    <p>
                      {day === today
                        ? 'Сегодня'
                        : day === addCalendarDays(today, -1)
                          ? 'Вчера'
                          : formatCalendarDate(day, { day: 'numeric', month: 'long' })}{' '}
                      · {duration(opened.duration_minutes)}
                    </p>
                  </header>
                  {editing ? (
                    <Suspense fallback={<LoadingState />}>
                      <CardioSessionForm
                        timeZone={timeZone}
                        preset={opened}
                        onCancel={() => setEditing(false)}
                        onSaved={() => {
                          setEditing(false);
                          setOpened(null);
                        }}
                      />
                    </Suspense>
                  ) : (
                    <>
                      <Button
                        disabled={save.isPending}
                        onClick={() => {
                          const payload =
                            retry ??
                            payloadFromDraft({
                              ...emptyDraft(timeZone),
                              activityType: opened.activity_type,
                              duration: String(opened.duration_minutes),
                            });
                          client.setQueryData(retryKey, payload);
                          save.mutate(payload);
                        }}
                      >
                        Записать {duration(opened.duration_minutes)}
                      </Button>
                      <Button
                        disabled={save.isPending || !!retry}
                        variant="secondary"
                        onClick={() => setEditing(true)}
                      >
                        Изменить
                      </Button>
                    </>
                  )}
                </>
              )}
              {save.isError && (
                <p role="alert">
                  {opened === 'weight' &&
                  save.error instanceof ApiError &&
                  save.error.status === 409
                    ? 'Данные изменились. Проверьте вес в дневнике перед новой записью.'
                    : 'Не удалось подтвердить запись. Проверьте дневник перед повтором.'}
                </p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
