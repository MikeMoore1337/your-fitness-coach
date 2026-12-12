import { captureFirstTouchAttribution } from '../analytics/attribution';
import { appUrlForHostname } from './appUrl';

export const PUBLIC_PROGRAM_SLUG = 'full-body-3-days';
export const PUBLIC_PROGRAM_TEMPLATE_SLUG = 'strength-fullbody-3d';
export const PUBLIC_PROGRAM_PATH =
  '/app?section=programs&view=manage&start=templates&public_program=full-body-3-days';
export const PUBLIC_NUTRITION_PATH = '/app?section=nutrition&public_kbju=1';

export type PublicNutritionDraft = {
  calories: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
};

type PublicAppHandoff =
  | { destination: 'program' | 'trainer' }
  | { destination: 'exercise'; exercise_slug: string }
  | { destination: 'nutrition'; nutrition: PublicNutritionDraft };

export function publicExercisePath(slug: string): string {
  return `/app?section=programs&view=manage&start=create&exercise_slug=${encodeURIComponent(slug)}`;
}

export function publicAppHref(path: string): string {
  const app = appUrlForHostname(window.location.hostname);
  return app === '/app' ? path : new URL(path, app).toString();
}

export async function preparePublicAppHandoff(handoff: PublicAppHandoff): Promise<void> {
  const response = await fetch('/api/v1/public/app-handoff', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...handoff, attribution: captureFirstTouchAttribution() }),
  });
  if (!response.ok) throw new Error('Не удалось подготовить переход');
}
