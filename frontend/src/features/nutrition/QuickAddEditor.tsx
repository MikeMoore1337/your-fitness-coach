import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { components } from '../../shared/api/schema';
import type { FoodDiaryEntry } from '../../shared/api/types';
import { invalidateNutritionSummaries } from '../../shared/queryKeys';
import { Button, Field, Input } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';

const fields = [
  ['energy_kcal', 'Калории, ккал'],
  ['protein_g', 'Белки, г'],
  ['fat_g', 'Жиры, г'],
  ['carbs_g', 'Углеводы, г'],
] as const;

type Patch = components['schemas']['FoodDiaryQuickAddUpdate'];

export function QuickAddEditor({ entry, onClose }: { entry: FoodDiaryEntry; onClose: () => void }) {
  // A background refetch must never give an old draft a newer version.
  const [original] = useState(entry);
  const saving = useRef(false);
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const update = useMutation({
    mutationFn: (quick_add: Patch) =>
      api<FoodDiaryEntry>(`/api/v1/nutrition/diary/entries/${original.id}`, {
        method: 'PATCH',
        body: { quick_add },
      }),
    onSuccess: async () => {
      await invalidateNutritionSummaries(queryClient);
      onClose();
      toast('Запись обновлена');
    },
    onError: async (error) => {
      if ('status' in error && error.status === 409)
        await invalidateNutritionSummaries(queryClient);
    },
    onSettled: () => {
      saving.current = false;
    },
  });
  const conflict =
    original.updated_at !== entry.updated_at ||
    (update.error && 'status' in update.error && update.error.status === 409);
  const firstMissing = fields.find(([key]) => original.nutrition[key] == null)?.[0];
  return (
    <form
      className="nutrition-entry-editor nutrition-entry-editor--quick"
      aria-label={`Изменить КБЖУ: ${original.food_name}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (saving.current || conflict) return;
        const values = new FormData(event.currentTarget);
        const patch: Patch = { expected_version: original.updated_at };
        for (const [key] of fields) {
          const value = values.get(key);
          const before = original.nutrition[key];
          if (typeof value !== 'string') return;
          if (!value && before != null) patch[key] = null;
          if (value && (before == null || Number(before) !== Number(value))) patch[key] = value;
        }
        if (Object.keys(patch).length === 1) {
          onClose();
          return;
        }
        saving.current = true;
        update.mutate(patch);
      }}
    >
      <p className="muted">Оставьте неизвестные БЖУ пустыми. Укажите 0, если значение нулевое.</p>
      {fields.map(([key, label]) => {
        const id = `nutrition-entry-${entry.id}-${key}`;
        const energy = key === 'energy_kcal';
        const value = original.nutrition[key];
        return (
          <Field key={key} label={label} labelFor={id}>
            <Input
              id={id}
              name={key}
              type="number"
              inputMode="decimal"
              min={energy ? '0.01' : '0'}
              max={energy ? '10000' : '1000'}
              step={energy ? '0.01' : '0.001'}
              required={energy}
              defaultValue={value == null ? '' : Number(value)}
              autoFocus={key === (firstMissing ?? 'energy_kcal')}
              disabled={update.isPending}
            />
          </Field>
        );
      })}
      {(conflict || update.error) && !update.isPending && (
        <div className="nutrition-inline-error" role="alert">
          {conflict
            ? 'Запись уже изменилась. Закройте форму и откройте запись заново, чтобы сверить данные.'
            : 'Не удалось сохранить изменения. Проверьте данные и повторите попытку.'}
        </div>
      )}
      <div className="nutrition-entry-editor__actions">
        <Button type="submit" disabled={update.isPending || Boolean(conflict)}>
          {update.isPending ? 'Сохраняем…' : 'Сохранить'}
        </Button>
        <Button type="button" variant="ghost" disabled={update.isPending} onClick={onClose}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
