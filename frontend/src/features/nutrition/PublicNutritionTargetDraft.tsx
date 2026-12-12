import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { NutritionTarget } from '../../shared/api/types';
import { trackGrowthEvent } from '../../shared/analytics/productEvents';
import type { PublicNutritionDraft } from '../../shared/navigation/publicAppHandoff';
import { invalidateNutritionSummaries, queryKeys } from '../../shared/queryKeys';
import { Button, Card } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';

export function PublicNutritionTargetDraft({
  initial,
  onSaved,
}: {
  initial?: NutritionTarget | null;
  onSaved?: () => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<PublicNutritionDraft | null | undefined>(undefined);
  const [dismissed, setDismissed] = useState(false);
  const { toast } = useFeedback();
  const queryClient = useQueryClient();
  const receive = useMutation({
    mutationFn: () =>
      api<PublicNutritionDraft | null>('/api/v1/nutrition/targets/public-preview', {
        method: 'POST',
      }),
    onSuccess: setDraft,
    onError: () => toast('Не удалось загрузить расчёт. Попробуйте ещё раз.', 'error'),
  });
  const save = useMutation({
    mutationFn: (values: PublicNutritionDraft) =>
      api<NutritionTarget>('/api/v1/nutrition/targets/manual', { method: 'POST', body: values }),
    onSuccess: async (target) => {
      if (target.id !== initial?.id) {
        trackGrowthEvent('calculator_saved', { dedupe: 'session', dedupeKey: String(target.id) });
      }
      setDismissed(true);
      await Promise.all([
        invalidateNutritionSummaries(queryClient),
        queryClient.invalidateQueries({ queryKey: queryKeys.nutrition.targetHistory() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.nutrition.currentTarget }),
        onSaved?.(),
      ]);
      toast('Ориентиры КБЖУ сохранены');
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });
  if (dismissed) return null;
  return (
    <Card title="Расчёт КБЖУ с сайта" collapsible={false}>
      <div className="stack">
        {draft === undefined && (
          <Button type="button" disabled={receive.isPending} onClick={() => receive.mutate()}>
            {receive.isPending ? 'Загружаем…' : 'Проверить расчёт'}
          </Button>
        )}
        {draft === null && (
          <p role="status">Расчёт недоступен. Его можно перенести с сайта заново.</p>
        )}
        {draft && (
          <>
            <p>
              {draft.calories} ккал · Белки {draft.protein_g} г · Жиры {draft.fat_g} г · Углеводы{' '}
              {draft.carbs_g} г
            </p>
            <p>
              После подтверждения эти значения станут вашими базовыми ориентирами с сегодняшнего
              дня.
            </p>
            <Button type="button" disabled={save.isPending} onClick={() => save.mutate(draft)}>
              {save.isPending ? 'Сохраняем…' : 'Сохранить ориентиры'}
            </Button>
          </>
        )}
        <button
          type="button"
          className="secondary"
          disabled={save.isPending || receive.isPending}
          onClick={() => setDismissed(true)}
        >
          Закрыть расчёт
        </button>
      </div>
    </Card>
  );
}
