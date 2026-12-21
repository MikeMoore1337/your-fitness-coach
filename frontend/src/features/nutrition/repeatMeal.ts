import { api } from '../../shared/api/client';
import type {
  FoodDiaryDay,
  FoodDiaryCopyPreviewResponse,
  FoodDiaryCopyResponse,
} from '../../shared/api/types';

export function repeatMealBody(
  candidate: NonNullable<FoodDiaryDay['repeat_candidate']>,
  date: string,
) {
  return {
    source_date: candidate.source_date,
    source_meal_type: candidate.source_meal_type,
    target_date: date,
    target_meal_type: candidate.source_meal_type,
  };
}
type Body = ReturnType<typeof repeatMealBody>;
export function previewMeal(body: Body) {
  return api<FoodDiaryCopyPreviewResponse>('/api/v1/nutrition/diary/copy/meal/preview', {
    method: 'POST',
    body,
  });
}
export function confirmMeal(body: Body, key: string, token: string) {
  return api<FoodDiaryCopyResponse>('/api/v1/nutrition/diary/copy/meal', {
    method: 'POST',
    headers: { 'Idempotency-Key': key, 'X-Require-Empty-Meal': 'true' },
    body: { ...body, preview_token: token + '~quick' },
  });
}
