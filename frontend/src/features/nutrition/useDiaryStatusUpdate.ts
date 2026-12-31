import { useMutation, useQueryClient } from '@tanstack/react-query';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';
import { api } from '../../shared/api/client';
import type { FoodDiaryDay } from '../../shared/api/types';
import { invalidateNutritionSummaries, queryKeys } from '../../shared/queryKeys';
import { useFeedback } from '../../shared/ui/FeedbackProvider';

export function useDiaryStatusUpdate(
  diaryDate: string,
  currentStatus: FoodDiaryDay['status'],
  onChanged?: () => void,
) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  return useMutation({
    mutationFn: (status: FoodDiaryDay['status']) =>
      api<FoodDiaryDay>('/api/v1/nutrition/diary/status', {
        method: 'PUT',
        body: {
          diary_date: diaryDate,
          status,
          ...(currentStatus === 'fasted' ? { expected_explicit_status: 'fasted' } : {}),
        },
      }),
    onError: async (error) => {
      if ('status' in error && error.status === 409) {
        await invalidateNutritionSummaries(queryClient);
        toast('Отметка уже изменилась. Проверьте статус дня.', 'error');
      }
    },
    onSuccess: async (updated, status) => {
      if (status === 'incomplete') {
        trackProductEvent({
          name: 'nutrition_incomplete_day_confirmed',
          surface: productEventSurface(),
        });
      }
      trackProductEvent({
        name: 'nutrition_food_completeness_set',
        surface: productEventSurface(),
        status,
      });
      await queryClient.cancelQueries({
        queryKey: queryKeys.nutrition.diaryDate(updated.diary_date),
      });
      queryClient.setQueryData(queryKeys.nutrition.diaryDate(updated.diary_date), updated);
      onChanged?.();
      await invalidateNutritionSummaries(queryClient);
      toast('Полнота дня обновлена');
    },
  });
}
