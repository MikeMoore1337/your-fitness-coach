import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MealPlanner } from '../../../../src/features/nutrition/MealPlanner';
import type { NutritionPlanDay, NutritionPlanWeek } from '../../../../src/shared/api/types';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/shared/api/client', () => ({
  api: apiMock,
  ApiError: class ApiError extends Error {},
}));

const nutrition = {
  energy_kcal: '120.00',
  protein_g: '12.000',
  fat_g: '4.000',
  carbs_g: '8.000',
  fiber_g: '2.000',
};
const targets = {
  energy_kcal: '2000.00',
  protein_g: '140.000',
  fat_g: '70.000',
  carbs_g: '220.000',
};

function makeDay(date = '2026-08-19'): NutritionPlanDay {
  return {
    plan_date: date,
    timezone: 'Europe/Moscow',
    revision: 1,
    slots: [
      {
        meal_type: 'breakfast',
        planned: nutrition,
        items: [
          {
            id: 7,
            meal_type: 'breakfast',
            position: 0,
            item_kind: 'food',
            food_id: 11,
            recipe_id: null,
            source_template_id: null,
            name: 'Овсянка',
            brand: null,
            amount: '100.000',
            amount_unit: 'g',
            weight_g: '100.000',
            nutrition,
            available: true,
            status: 'planned',
            diary_entry_id: null,
          },
        ],
      },
      ...(['lunch', 'dinner', 'snacks'] as const).map((meal_type) => ({
        meal_type,
        planned: {
          ...nutrition,
          energy_kcal: '0.00',
          protein_g: '0.000',
          fat_g: '0.000',
          carbs_g: '0.000',
        },
        items: [],
      })),
    ],
    planned: nutrition,
    targets,
    remaining: {
      energy_kcal: '1880.00',
      protein_g: '128.000',
      fat_g: '66.000',
      carbs_g: '212.000',
    },
    nutrition_complete: true,
    updated_at: '2026-08-19T08:00:00Z',
    replayed: false,
  };
}

function makeWeek(): NutritionPlanWeek {
  const days = Array.from({ length: 7 }, (_, index) =>
    makeDay(`2026-08-${String(17 + index).padStart(2, '0')}`),
  );
  return {
    week_start: '2026-08-17',
    week_end: '2026-08-23',
    timezone: 'Europe/Moscow',
    days,
    planned: {
      ...nutrition,
      energy_kcal: '840.00',
      protein_g: '84.000',
      fat_g: '28.000',
      carbs_g: '56.000',
      fiber_g: '14.000',
    },
    targets: {
      ...targets,
      energy_kcal: '14000.00',
      protein_g: '980.000',
      fat_g: '490.000',
      carbs_g: '1540.000',
    },
    remaining: {
      energy_kcal: '13160.00',
      protein_g: '896.000',
      fat_g: '462.000',
      carbs_g: '1484.000',
    },
    nutrition_complete: true,
  };
}

function renderPlanner() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <MealPlanner initialDate="2026-08-19" timeZone="Europe/Moscow" />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

describe('MealPlanner', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockImplementation(
      (path: string, options?: { method?: string; body?: { constraints?: unknown } }) => {
        if (path === '/api/v1/nutrition/plans/suggestions/preview')
          return Promise.resolve({
            diary_date: '2026-08-19',
            meal_type: 'breakfast',
            items: [
              {
                position: 0,
                item_kind: 'food',
                food_id: 11,
                recipe_id: null,
                name: 'Овсянка',
                brand: null,
                amount: '100.000',
                amount_unit: 'g',
                nutrition,
                nutrition_confidence: 'exact',
              },
            ],
            before: nutrition,
            addition: nutrition,
            after: { energy_kcal: '240', protein_g: '24', fat_g: '8', carbs_g: '16', fiber_g: '4' },
            diary: { energy_kcal: '0', protein_g: '0', fat_g: '0', carbs_g: '0', fiber_g: '0' },
            planned: nutrition,
            projected_after: {
              energy_kcal: '240',
              protein_g: '24',
              fat_g: '8',
              carbs_g: '16',
              fiber_g: '4',
            },
            targets,
            target_id: 1,
            target_source: 'manual',
            target_effective_from: '2026-08-19',
            target_weight_kg: null,
            target_goal: null,
            constraint_status: options?.body?.constraints ? 'satisfied' : 'not_set',
            constraint_messages: [],
            preference_message: null,
            preview_token: 'd'.repeat(64),
          });
        if (path.includes('/plans/suggestions'))
          return Promise.resolve({
            mode: 'deterministic',
            diary_date: '2026-08-19',
            targets,
            remaining: {
              energy_kcal: '1880.00',
              protein_g: '128.000',
              fat_g: '66.000',
              carbs_g: '212.000',
            },
            remaining_confidence: 'exact',
            limitations: [],
            max_candidates: 6,
            candidates: [
              {
                candidate_id: 'food:11',
                candidate_kind: 'food',
                identity_id: 11,
                name: 'Овсянка',
                items: [
                  {
                    position: 0,
                    item_kind: 'food',
                    food_id: 11,
                    recipe_id: null,
                    name: 'Овсянка',
                    brand: null,
                    amount: '100.000',
                    amount_unit: 'g',
                    nutrition,
                    nutrition_confidence: 'exact',
                  },
                ],
                nutrition,
                nutrition_confidence: 'exact',
                sources: ['recent'],
                reasons: ['recent'],
              },
            ],
          });
        if (options?.method === 'POST' && path.includes('/action'))
          return Promise.resolve({
            action: 'consume',
            item: { ...makeDay().slots[0]!.items[0]!, status: 'consumed', diary_entry_id: 44 },
            day: makeDay(),
            diary_entry_id: 44,
            replayed: false,
            diagnostic: 'planned_item_consumed',
          });
        if (path.endsWith('/copy/preview'))
          return Promise.resolve({
            meals: 1,
            lines: [],
            totals: { energy_kcal: 100, protein_g: 1, fat_g: 1, carbs_g: 1 },
            preview_token: 'b'.repeat(64),
          });
        if (options?.method === 'POST') return Promise.resolve(makeDay());
        if (path.includes('/plans/day')) return Promise.resolve(makeDay());
        if (path.includes('/plans/week')) return Promise.resolve(makeWeek());
        if (path.includes('/foods/favorites'))
          return Promise.resolve({ items: [], total: 0, limit: 20, offset: 0 });
        if (path.includes('/foods/recent')) {
          return Promise.resolve({
            items: [{ id: 11, name: 'Овсянка', brand: null }],
            total: 1,
            limit: 20,
            offset: 0,
          });
        }
        if (path.includes('/recipes'))
          return Promise.resolve({ items: [], total: 0, limit: 50, offset: 0 });
        if (path.includes('/templates'))
          return Promise.resolve({ items: [], total: 0, limit: 50, offset: 0 });
        throw new Error(`Unexpected API call: ${path}`);
      },
    );
  });

  afterEach(() => cleanup());

  it('показывает план и факт и передаёт версию только после подтверждения отмены', async () => {
    const fallback = apiMock.getMockImplementation()!;
    const day = makeDay();
    Object.assign(day.slots[0]!.items[0]!, { status: 'consumed', diary_entry_id: 44 });
    const version = '2026-08-19T10:30:00';
    apiMock.mockImplementation((path: string, opts) => {
      if (path.includes('/plans/day')) return Promise.resolve(day);
      if (path.includes('/diary?'))
        return Promise.resolve({
          meals: [
            {
              entries: [{ id: 44, amount: '75', amount_unit: 'g', nutrition, updated_at: version }],
            },
          ],
        });
      return fallback(path, opts);
    });
    renderPlanner();
    fireEvent.click(screen.getByText('План питания'));
    expect(await screen.findByText(/Съедено · 75 г/)).toBeVisible();
    expect(screen.getByText('План · 100 г')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Отменить подтверждение' }));
    expect(apiMock.mock.calls.some(([url]) => url.endsWith('/action'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Убрать из дневника' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/plans/items/7/action',
        expect.objectContaining({
          body: {
            action: 'undo',
            expected_entry_id: 44,
            expected_entry_version: version,
            expected_revision: 1,
          },
        }),
      ),
    );
  });

  it('показывает другую порцию до записи и сохраняет исходный план', async () => {
    renderPlanner();
    fireEvent.click(screen.getByText('План питания'));
    fireEvent.change(await screen.findByLabelText('Количество для Овсянка'), {
      target: { value: '75' },
    });
    expect(screen.getByText('Моя порция · 75 г')).toBeVisible();
    expect(screen.getByText('План · 100 г')).toBeVisible();
    expect(apiMock.mock.calls.some(([url]) => url.endsWith('/action'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Изменить и записать Овсянка' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/plans/items/7/action',
        expect.objectContaining({
          body: expect.objectContaining({
            action: 'edit_and_consume',
            amount: '75',
            expected_revision: 1,
          }),
        }),
      ),
    );
  });

  it('loads a day plan only after opening, shows target versus planned facts and adds a food', async () => {
    renderPlanner();
    const planner = screen.getByTestId('meal-planner');
    expect(apiMock).not.toHaveBeenCalled();
    fireEvent.click(within(planner).getByText('План питания'));

    expect(await screen.findByText('Овсянка', { selector: 'strong' })).toBeVisible();
    expect(screen.getByText('120 ккал')).toBeVisible();
    expect(screen.getByText(/1[\s\u00a0]880 ккал/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Что добавить'), { target: { value: '11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в план' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/nutrition/plans/items?plan_date=2026-08-19'),
        expect.objectContaining({
          method: 'POST',
          body: { food_id: 11, amount: '100', amount_unit: 'g' },
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        }),
      ),
    );
  });

  it('cancels a week preview without committing', async () => {
    renderPlanner();
    fireEvent.click(screen.getByText('План питания'));
    fireEvent.click(await screen.findByText('Копировать день или неделю'));
    fireEvent.click(screen.getByRole('tab', { name: 'Семь дней' }));
    fireEvent.click(screen.getByText('Проверить даты'));
    fireEvent.click(await screen.findByText('Отменить'));
    expect(apiMock).toHaveBeenCalledWith(
      '/api/v1/nutrition/plans/copy/preview',
      expect.objectContaining({ body: expect.objectContaining({ days: 7, source: 'plan' }) }),
    );
    expect(apiMock.mock.calls.some(([path]) => path.endsWith('/copy/confirm'))).toBe(false);
  });

  it('switches to the seven-day plan view with the shared week strip', async () => {
    renderPlanner();
    fireEvent.click(screen.getByText('План питания'));
    await screen.findByText('Овсянка', { selector: 'strong' });
    fireEvent.click(screen.getByRole('tab', { name: 'Неделя' }));

    expect(await screen.findByRole('heading', { name: 'Неделя плана' })).toBeVisible();
    expect(await screen.findByRole('region', { name: 'Планы по дням' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Открыть день' })).toHaveLength(7);
  });

  it('fills a plan only after explicit review and exposes planned-item consumption', async () => {
    renderPlanner();
    fireEvent.click(screen.getByText('План питания'));
    const planSuggestions = await screen.findByRole('region', { name: 'Варианты для плана' });
    const verifyButton = await within(planSuggestions).findByRole('button', {
      name: 'Проверить вариант',
    });
    fireEvent.click(verifyButton);
    expect(within(planSuggestions).getByRole('button', { name: 'Добавить в план' })).toBeVisible();
    await waitFor(() =>
      expect(
        within(planSuggestions).getByRole('button', { name: 'Добавить в план' }),
      ).toBeEnabled(),
    );
    fireEvent.click(within(planSuggestions).getByText('Предпочтения и ограничения'));
    fireEvent.change(within(planSuggestions).getByLabelText('Жиры, г'), {
      target: { value: '20' },
    });
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/plans/suggestions/preview',
        expect.objectContaining({
          body: expect.objectContaining({
            constraints: { max_fat_g: '20', preferred_food_ids: [], excluded_food_ids: [] },
          }),
        }),
      ),
    );
    await waitFor(() =>
      expect(
        within(planSuggestions).getByRole('button', { name: 'Добавить в план' }),
      ).toBeEnabled(),
    );
    fireEvent.click(within(planSuggestions).getByRole('button', { name: 'Добавить в план' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/plans/fill',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            candidate_id: 'food:11',
            expected_revision: 1,
            preview_token: 'd'.repeat(64),
            constraints: { max_fat_g: '20', preferred_food_ids: [], excluded_food_ids: [] },
            items: [{ position: 0, food_id: 11, amount: '100.000', amount_unit: 'g' }],
          }),
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        }),
      ),
    );

    await screen.findByRole('button', { name: 'Съел Овсянка' });
    fireEvent.click(screen.getByRole('button', { name: 'Съел Овсянка' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/plans/items/7/action',
        expect.objectContaining({
          method: 'POST',
          body: { action: 'consume', expected_revision: 1 },
          headers: expect.objectContaining({ 'Idempotency-Key': expect.any(String) }),
        }),
      ),
    );
  });
});
