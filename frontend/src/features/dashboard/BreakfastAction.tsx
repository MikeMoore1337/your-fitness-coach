import { useRef, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FoodDiaryDay } from '../../shared/api/types';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';
import { addCalendarDays, dateInputValue } from '../../shared/dateTime';
import { AppLink } from '../../shared/navigation/router';
import { invalidateNutritionSummaries } from '../../shared/queryKeys';
import { Button } from '../../shared/ui/common';
import { confirmMeal, previewMeal, repeatMealBody } from '../nutrition/repeatMeal';

export function BreakfastAction({
  userId,
  candidate,
  today,
  timeZone,
  children,
}: {
  userId?: number;
  candidate?: FoodDiaryDay['repeat_candidate'];
  today: string;
  timeZone: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const eligible =
    candidate?.source_meal_type === 'breakfast' &&
    candidate.entry_count > 0 &&
    candidate.source_date === addCalendarDays(today, -1);
  const key = useRef<string | null>(null);
  const preview = useQuery({
    queryKey: [
      'nutrition',
      'breakfast-preview',
      userId,
      today,
      candidate?.source_date,
      candidate?.entry_count,
    ],
    enabled: eligible,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    queryFn: () =>
      candidate
        ? previewMeal(repeatMealBody(candidate, today))
        : Promise.reject(new Error('Нет завтрака для повтора')),
  });
  const save = useMutation({
    mutationFn: async () => {
      if (!eligible || !preview.data || today !== dateInputValue(new Date(), timeZone))
        throw new Error('Проверьте дату');
      if (!key.current) {
        key.current = crypto.randomUUID();
        trackProductEvent({
          name: 'nutrition_food_repeat_used',
          surface: productEventSurface(),
          scope: 'meal',
          outcome: 'started',
        });
      }
      return confirmMeal(repeatMealBody(candidate, today), key.current, preview.data.preview_token);
    },
    onSuccess: async () => {
      trackProductEvent({
        name: 'nutrition_food_repeat_used',
        surface: productEventSurface(),
        scope: 'meal',
        outcome: 'completed',
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ['nutrition', 'foods', 'recent'] }),
        invalidateNutritionSummaries(client),
      ]);
    },
    onError: async (err) => {
      if ('status' in err && err.status === 409) await invalidateNutritionSummaries(client);
    },
  });
  if (save.isSuccess)
    return (
      <>
        <div className="today-workout-copy breakfast-summary" role="status">
          <span>Сохранено</span>
          <h2 id="today-workout-title">Завтрак добавлен</h2>
          <p>
            Сегодня ·{' '}
            {new Date(save.submittedAt).toLocaleTimeString('ru-RU', {
              hour: '2-digit',
              minute: '2-digit',
              timeZone,
            })}
          </p>
        </div>
        <AppLink className="button-link" to="/app?section=nutrition">
          Открыть дневник
        </AppLink>
      </>
    );
  if (!eligible || !preview.data?.entries.length || preview.isError) return children;
  const conflict = save.error && 'status' in save.error && save.error.status === 409;
  return (
    <>
      <div className="today-workout-copy breakfast-summary">
        <span>Питание</span>
        <h2 id="today-workout-title">Завтрак</h2>
        <p>Вчера · {preview.data.entries.map((e) => e.food_name).join(', ')}</p>
        {save.isError && (
          <p role="alert">
            {conflict
              ? 'Состав изменился. Проверьте дневник.'
              : 'Не удалось подтвердить запись. Проверьте дневник перед повтором.'}
          </p>
        )}
      </div>
      <div className="today-workout-actions">
        <Button
          fullWidth
          type="button"
          disabled={save.isPending || !!conflict}
          onClick={() => save.mutate()}
        >
          Повторить завтрак
        </Button>
        <AppLink className="button-link secondary-link" to="/app?section=nutrition">
          Изменить
        </AppLink>
      </div>
    </>
  );
}
