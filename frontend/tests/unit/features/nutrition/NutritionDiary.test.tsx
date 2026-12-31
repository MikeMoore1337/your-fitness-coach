import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NutritionDiary } from '../../../../src/features/nutrition/NutritionDiary';
import type { Food, FoodDiaryDay, FoodDiaryEntry } from '../../../../src/shared/api/types';
import {
  PRODUCT_EVENT_NAME,
  type ProductEventEnvelope,
} from '../../../../src/shared/analytics/productEvents';
import { dateInputValue } from '../../../../src/shared/dateTime';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const apiMock = vi.hoisted(() => vi.fn());
const useAuthMock = vi.hoisted(() => vi.fn());

vi.mock('../../../../src/shared/api/client', () => ({
  api: (path: string, ...args: unknown[]) =>
    path === '/api/v1/nutrition-notes/consent'
      ? Promise.resolve({ status: 'revoked' })
      : apiMock(path, ...args),
  AUTH_ACCOUNT_SWITCH_EVENT: 'fit:auth-account-switch',
  AUTH_LOGOUT_EVENT: 'fit:auth-logout',
  AUTH_VERIFIED_LOGIN_EVENT: 'fit:auth-verified-login',
}));
vi.mock('../../../../src/app/AuthProvider', () => ({ useAuth: useAuthMock }));
vi.mock('../../../../src/features/nutrition/HydrationTracker', () => ({
  HydrationTracker: ({ diaryDate }: { diaryDate: string }) => (
    <section aria-label="Гидратация">
      <h2>Напитки</h2>
      Гидратация за {diaryDate}
    </section>
  ),
}));

const nutrition = {
  energy_kcal: '420.00',
  protein_g: '18.500',
  fat_g: '12.000',
  carbs_g: '54.000',
  fiber_g: '7.000',
};

const entry: FoodDiaryEntry = {
  id: 41,
  diary_date: '2026-08-19',
  meal_type: 'breakfast',
  food_id: 7,
  recipe_id: null,
  entry_kind: 'food',
  logged_at: null,
  food_name: 'Овсяная каша',
  food_brand: null,
  amount: '100.000',
  amount_unit: 'g',
  weight_g: '100.000',
  serving_amount: '1.000',
  serving_unit: 'serving',
  serving_weight_g: '50.000',
  nutrition,
  created_at: '2026-08-19T07:00:00Z',
  updated_at: '2026-08-19T07:00:00Z',
};

const food: Food = {
  id: 7,
  name: 'Овсяная каша',
  brand: null,
  barcode: null,
  energy_kcal_per_100g: '420.00',
  protein_g_per_100g: '18.500',
  fat_g_per_100g: '12.000',
  carbs_g_per_100g: '54.000',
  fiber_g_per_100g: '7.000',
  nutrition_basis_kind: 'per_100_g',
  nutrition_basis_amount: '100.000',
  nutrition_basis_unit: 'g',
  catalog_quality: 'verified',
  provenance: 'internal',
  trust_level: 'verified',
  canonical_complete: true,
  standard_serving_amount: '1.000',
  standard_serving_unit: 'serving',
  standard_serving_weight_g: '50.000',
  food_type: 'system',
  is_favorite: true,
  last_used_at: '2026-08-18T07:00:00Z',
  created_at: '2026-08-01T07:00:00Z',
  updated_at: '2026-08-01T07:00:00Z',
};

function makeDay(entries: FoodDiaryEntry[] = [entry]): FoodDiaryDay {
  return {
    diary_date: '2026-08-19',
    timezone: 'Europe/Moscow',
    meals: [
      { meal_type: 'breakfast', entries, totals: entries.length ? nutrition : zeroNutrition },
      { meal_type: 'lunch', entries: [], totals: zeroNutrition },
      { meal_type: 'dinner', entries: [], totals: zeroNutrition },
      { meal_type: 'snacks', entries: [], totals: zeroNutrition },
    ],
    totals: entries.length ? nutrition : zeroNutrition,
    targets: {
      energy_kcal: '2000.00',
      protein_g: '140.000',
      fat_g: '70.000',
      carbs_g: '220.000',
    },
    remaining: {
      energy_kcal: entries.length ? '1580.00' : '2000.00',
      protein_g: entries.length ? '121.500' : '140.000',
      fat_g: entries.length ? '58.000' : '70.000',
      carbs_g: entries.length ? '166.000' : '220.000',
    },
    status: entries.length ? 'incomplete' : 'unlogged',
    status_is_explicit: false,
  };
}

const zeroNutrition = {
  energy_kcal: '0.00',
  protein_g: '0.000',
  fat_g: '0.000',
  carbs_g: '0.000',
  fiber_g: null,
};

function snackDay(
  protein_g: string | null,
  fat_g: string | null,
  carbs_g: string | null,
  withTarget: boolean,
): FoodDiaryDay {
  const day = makeDay([]);
  const totals = { energy_kcal: '320.00', protein_g, fat_g, carbs_g, fiber_g: null };
  const snack: FoodDiaryEntry = {
    ...entry,
    food_id: null,
    food_name: 'Перекус после прогулки',
    meal_type: 'snacks',
    entry_kind: 'quick_add',
    amount: '1',
    amount_unit: 'serving',
    weight_g: null,
    nutrition: totals,
  };
  day.meals[3] = { meal_type: 'snacks', entries: [snack], totals };
  day.status = 'incomplete';
  day.totals = totals;
  day.targets = withTarget
    ? { energy_kcal: '2200', protein_g: '150', fat_g: '80', carbs_g: '220' }
    : null;
  day.remaining = withTarget
    ? {
        energy_kcal: '1880',
        protein_g: protein_g === null ? null : String(150 - Number(protein_g)),
        fat_g: fat_g === null ? null : String(80 - Number(fat_g)),
        carbs_g: carbs_g === null ? null : String(220 - Number(carbs_g)),
      }
    : null;
  return day;
}

function renderDiary({
  initialFoodQuickAdd = false,
  readOnlyEntries = false,
  demoSafeMode = false,
}: { initialFoodQuickAdd?: boolean; readOnlyEntries?: boolean; demoSafeMode?: boolean } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <NutritionDiary
          initialDate="2026-08-19"
          initialFoodQuickAdd={initialFoodQuickAdd}
          readOnlyEntries={readOnlyEntries}
          demoSafeMode={demoSafeMode}
          timeZone="Europe/Moscow"
        />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

function breakfastSection(): HTMLElement {
  return screen.getByRole('heading', { name: 'Завтрак' }).closest('section') as HTMLElement;
}

describe('NutritionDiary', () => {
  beforeEach(() => {
    localStorage.clear();
    apiMock.mockReset();
    useAuthMock.mockReturnValue({ user: { id: 10 } });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('не дублирует итоги дня без плана', async () => {
    apiMock.mockImplementation(async (path: string) =>
      path.includes('/plans/day') ? { slots: [{ items: [] }] } : makeDay(),
    );
    const { queryClient } = renderDiary();
    await screen.findByRole('button', { name: 'Копировать день' });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByText('В плане')).toBeNull();
  });
  it('сравнивает съеденное с непустым планом', async () => {
    apiMock.mockImplementation(async (path: string) =>
      path.includes('/plans/day')
        ? {
            slots: [{ items: [{ id: 7 }] }],
            planned: { energy_kcal: '650' },
            nutrition_complete: true,
          }
        : makeDay(),
    );
    renderDiary();
    expect(await screen.findByText('В плане')).toHaveTextContent('650 ккал');
  });
  it('uses the same primary style and plus icon for food and water actions', () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary();

    const food = screen.getByTestId('nutrition-add-product');
    const water = screen.getByRole('button', { name: 'Добавить воду' });
    expect(food).toHaveClass('ui-button--primary');
    expect(water).toHaveClass('ui-button--primary');
    expect(food.querySelector('svg')).toHaveAttribute('data-icon', 'plus');
    expect(water.querySelector('svg')).toHaveAttribute('data-icon', 'plus');
  });

  it('explains why copying is unavailable when the day is empty', async () => {
    apiMock.mockResolvedValue(makeDay([]));
    renderDiary();

    const button = await screen.findByRole('button', { name: 'Копировать день' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('В этом дне нет записей для копирования.');
    expect(screen.getAllByText('Пока без записей')).toHaveLength(4);
    const summary = screen.getByRole('complementary', { name: 'КБЖУ' });
    expect(summary).toHaveTextContent('Нет записей о еде');
    expect(within(summary).getAllByText('Нет данных')).toHaveLength(4);
    expect(within(summary).queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows the existing goal when a macro total is unknown', async () => {
    const day = makeDay();
    day.totals = { ...day.totals, protein_g: null };
    day.remaining!.protein_g = null;
    apiMock.mockResolvedValue(day);
    renderDiary();

    const summary = await screen.findByRole('complementary', { name: 'КБЖУ' });
    expect(within(summary).getByText('Нет данных')).toBeVisible();
    expect(within(summary).getByText('Цель: 140 г')).toBeVisible();
    expect(within(summary).queryByRole('progressbar', { name: /Белки/ })).not.toBeInTheDocument();
    expect(summary).not.toHaveTextContent(/только калории|не указаны/);
  });

  it('explains the partial snack once and keeps protein progress after setting a goal', async () => {
    let withTarget = false;
    apiMock.mockImplementation(async () => snackDay('24', null, null, withTarget));
    const { queryClient } = renderDiary();
    const summary = await screen.findByRole('complementary', { name: 'КБЖУ' });
    const message = 'В перекусе не указаны жиры и углеводы';
    expect(within(summary).getByLabelText('Сумма макронутриентов')).toHaveTextContent('Белки24 г');
    expect(within(summary).getByText(message)).toBeVisible();

    withTarget = true;
    await act(async () => queryClient.refetchQueries({ queryKey: ['nutrition', 'diary'] }));
    expect(within(summary).getByRole('progressbar', { name: 'Белки: 24 из 150 г' })).toBeVisible();
    expect(within(summary).getByText('Осталось 126 г')).toBeVisible();
    expect(within(summary).getAllByRole('progressbar')).toHaveLength(2);
    expect(summary).not.toHaveTextContent(/только калории/i);
    expect(screen.getAllByText(message)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Перекусы' }));
    fireEvent.click(within(summary).getByRole('button', { name: message }));
    expect(document.activeElement).toHaveClass('nutrition-entry');
    fireEvent.click(screen.getByRole('button', { name: 'К полноте дня' }));
    expect(within(summary).getByRole('button', { name: /Изменить статус/ })).toHaveFocus();
    const details = within(screen.getByLabelText('Пищевая ценность записи'));
    for (const value of ['Б 24', 'Ж —', 'У —']) expect(details.getByText(value)).toBeVisible();
  });

  describe.each([false, true])('snack with target %s', (withTarget) => {
    it.each([
      [null, null, null, 'белки, жиры и углеводы'],
      ['24', null, null, 'жиры и углеводы'],
      [null, '8', null, 'белки и углеводы'],
      [null, null, '20', 'белки и жиры'],
      ['24', '0', null, 'углеводы'],
      ['24', null, '20', 'жиры'],
      [null, '8', '20', 'белки'],
      ['24', '0', '20', ''],
    ] as const)(
      'reports only missing snack values for %s / %s / %s',
      async (protein, fat, carbs, missing) => {
        apiMock.mockResolvedValue(snackDay(protein, fat, carbs, withTarget));
        renderDiary();
        const summary = await screen.findByRole('complementary', { name: 'КБЖУ' });
        if (protein === null && fat === null && carbs === null) {
          expect(summary).toHaveTextContent('Подтвердите день, чтобы учесть только калории.');
        } else {
          expect(summary).not.toHaveTextContent(/только калории/i);
        }
        if (missing) {
          expect(within(summary).getByText(`В перекусе не указаны ${missing}`)).toBeVisible();
        } else {
          expect(summary).not.toHaveTextContent(/не указаны/);
        }
        if (!withTarget) {
          expect(within(summary).queryByRole('progressbar')).not.toBeInTheDocument();
          const totals = within(summary).getByLabelText('Сумма макронутриентов');
          expect(totals).toHaveTextContent(`Белки${protein ?? '—'} г`);
          expect(totals).toHaveTextContent(`Жиры${fat ?? '—'} г`);
          expect(totals).toHaveTextContent(`Углеводы${carbs ?? '—'} г`);
          return;
        }
        expect(within(summary).getAllByRole('progressbar')).toHaveLength(
          1 + [protein, fat, carbs].filter((value) => value !== null).length,
        );
        if (fat === '0') {
          expect(
            within(summary).getByRole('progressbar', { name: 'Жиры: 0 из 80 г' }),
          ).toBeVisible();
          expect(within(summary).getByText('Осталось 80 г')).toBeVisible();
        }
      },
    );
  });

  it('keeps separate meal gaps across reload and drops only the deleted snack gap', async () => {
    const initial = snackDay('24', null, null, false);
    const breakfast = { ...nutrition, protein_g: null };
    const morning = { ...entry, id: 42, nutrition: breakfast };
    const toast = {
      ...entry,
      id: 43,
      food_name: 'Тост',
      nutrition: { ...zeroNutrition, energy_kcal: '80', protein_g: '2', carbs_g: '18' },
    };
    const breakfastTotals = { ...breakfast, energy_kcal: '500', carbs_g: '72', fiber_g: null };
    initial.meals[0] = {
      meal_type: 'breakfast',
      entries: [morning, toast],
      totals: breakfastTotals,
    };
    initial.totals = { ...initial.totals, energy_kcal: '820', protein_g: null };
    let day = initial;
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path.endsWith('/entries/41') && options?.method === 'DELETE') {
        day = { ...initial, meals: [initial.meals[0]!], totals: breakfastTotals };
        return;
      }
      return day;
    });
    const view = renderDiary();
    expect(await screen.findByText('Не во всех записях завтрака указаны белки')).toBeVisible();
    expect(screen.getByText('В перекусе не указаны жиры и углеводы')).toBeVisible();
    expect(screen.getByLabelText('Сумма макронутриентов')).toHaveTextContent('Белки— г');
    view.unmount();
    renderDiary();
    expect(await screen.findByText('В перекусе не указаны жиры и углеводы')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Перекусы' }));
    expect(screen.getByText('Б 24')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Удалить Перекус после прогулки' }));
    const dialog = await screen.findByRole('dialog', { name: 'Удалить запись?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(screen.queryByText(/В перекусе/)).not.toBeInTheDocument());
    expect(screen.getByText('Не во всех записях завтрака указаны белки')).toBeVisible();
    expect(screen.getByLabelText('Сумма макронутриентов')).toHaveTextContent('Жиры12 г');
  });

  it('keeps the mark on cancel and restores the same quick entry after explicit removal', async () => {
    let marked = true;
    const day = () => ({
      ...makeDay([]),
      status: marked ? 'fasted' : 'unlogged',
      status_is_explicit: marked,
    });
    apiMock.mockImplementation(async (path, options) => {
      if (path === '/api/v1/nutrition/diary/status' && options?.method === 'PUT') marked = false;
      if (path.startsWith('/api/v1/nutrition/diary')) return day();
      throw new Error(`Unexpected API call: ${path}`);
    });
    const first = renderDiary({ initialFoodQuickAdd: true });
    const notice = await screen.findByRole('dialog', { name: 'Изменить отметку' });
    expect(notice).toHaveTextContent('Без приёмов пищи');
    expect(notice).toHaveTextContent('19 августа 2026');
    expect(screen.queryByLabelText('Калории')).not.toBeInTheDocument();
    fireEvent.click(within(notice).getByRole('button', { name: 'Отмена' }));
    expect(marked).toBe(true);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    first.unmount();

    renderDiary({ initialFoodQuickAdd: true });
    const reopen = await screen.findByRole('dialog', { name: 'Изменить отметку' });
    const reset = within(reopen).getByRole('button', { name: 'Снять отметку' });
    reset.closest<HTMLElement>('.modal__panel')!.focus();
    fireEvent.click(reset);
    const form = await screen.findByRole('dialog', { name: 'Быстрый ввод' });
    expect(form).toHaveTextContent('2026-08-19');
    await waitFor(() => expect(within(form).getByLabelText('Калории')).toHaveFocus());
    expect(apiMock).toHaveBeenCalledWith('/api/v1/nutrition/diary/status', {
      method: 'PUT',
      body: { diary_date: '2026-08-19', status: 'unlogged', expected_explicit_status: 'fasted' },
    });
  });

  it('preserves a zero goal and zero consumption', async () => {
    const day = makeDay([]);
    day.status = 'fasted';
    day.status_is_explicit = true;
    day.targets!.energy_kcal = '0';
    day.remaining!.energy_kcal = '0';
    apiMock.mockResolvedValue(day);
    renderDiary();

    const summary = await screen.findByRole('complementary', { name: 'КБЖУ' });
    expect(
      within(summary).getByRole('progressbar', { name: 'Калории: 0 из 0 ккал' }),
    ).toBeVisible();
    expect(within(summary).getByText('Осталось 0 ккал')).toBeVisible();
  });

  it('preserves the significant excess status', async () => {
    const day = makeDay();
    day.totals = { ...day.totals, energy_kcal: '2400' };
    day.remaining!.energy_kcal = '-400';
    apiMock.mockResolvedValue(day);
    renderDiary();

    const summary = await screen.findByRole('complementary', { name: 'КБЖУ' });
    expect(within(summary).getByText('Выше ориентира на 400 ккал')).toBeVisible();
  });

  it('shows the unavailable copy action and its explanation in read-only demo', async () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary({ readOnlyEntries: true });

    const button = await screen.findByRole('button', { name: 'Копировать день' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(
      /копирование существующих записей доступно после входа/,
    );
    expect(screen.getByText(/копирование существующих записей доступно после входа/)).toBeVisible();
  });

  it('opens the quick food entry requested by the global action', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent')) {
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      }
      if (path.startsWith('/api/v1/nutrition/foods/favorites')) {
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary({ initialFoodQuickAdd: true });

    expect(await screen.findByRole('heading', { name: 'Быстрый ввод' })).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Быстрый ввод' })).toBeVisible();
  });

  it('shows all meals, entry macros, targets and navigates by date', async () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary();

    expect(await screen.findByText('Овсяная каша')).toBeInTheDocument();
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(
      expect.arrayContaining(['Еда', 'Завтрак', 'Обед', 'Ужин', 'Перекусы', 'КБЖУ', 'Напитки']),
    );
    const sectionOrder = screen
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent)
      .filter((heading) => ['Еда', 'КБЖУ', 'Напитки'].includes(heading ?? ''));
    expect(sectionOrder).toEqual(['КБЖУ', 'Еда', 'Напитки']);
    expect(screen.getByRole('complementary', { name: 'КБЖУ' })).toContainElement(
      screen.getByRole('button', { name: /Изменить статус/ }),
    );
    expect(screen.getByRole('progressbar', { name: /Калории: 420 из 2.+000 ккал/ })).toBeVisible();
    expect(screen.getByText('Б 18,5')).not.toBeVisible();

    const breakfastToggle = within(breakfastSection()).getByRole('button', { name: 'Завтрак' });
    expect(breakfastToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(breakfastToggle);
    expect(breakfastToggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Б 18,5')).toBeVisible();

    expect(screen.queryByRole('navigation', { name: 'Дата дневника' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /18 августа/i }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/v1/nutrition/diary?diary_date=2026-08-18'),
    );
    await waitFor(() =>
      expect(within(breakfastSection()).getByRole('button', { name: 'Завтрак' })).toHaveAttribute(
        'aria-expanded',
        'false',
      ),
    );
  });

  it('repeats one meal in one press, offers the next meal and can undo it', async () => {
    let logged = false;
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        return Promise.resolve({
          ...makeDay(logged ? [entry] : []),
          repeat_candidate: {
            source_date: '2026-08-18',
            source_meal_type: logged ? 'lunch' : 'breakfast',
            entry_count: 1,
          },
        });
      }
      if (path.endsWith('/copy/meal/preview') && options?.method === 'POST') {
        return Promise.resolve({
          copy_scope: 'meal',
          source_date: '2026-08-18',
          source_meal_type: 'breakfast',
          target_date: '2026-08-19',
          target_meal_type: 'breakfast',
          entries: [{ ...entry, diary_date: '2026-08-18' }],
          preview_token: 'meal-preview-token-1234567890',
          previewed_at: '2026-08-19T08:00:00Z',
        });
      }
      if (path.endsWith('/copy/meal') && options?.method === 'POST') {
        logged = true;
        return Promise.resolve({ entries: [entry], replayed: false });
      }
      if (path.endsWith(`/entries/${entry.id}~undo`) && options?.method === 'DELETE') {
        logged = false;
        return Promise.resolve();
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();

    const defaultRepeat = await screen.findByTestId('nutrition-repeat-default');
    expect(screen.getByText('Завтрак за 18.08.2026 — в дневник за 19.08.2026')).toBeVisible();
    expect(defaultRepeat).toHaveClass('ui-button--secondary');
    expect(within(breakfastSection()).getByTestId('nutrition-repeat-default')).toBeVisible();
    expect(screen.getByTestId('nutrition-add-product')).toHaveClass('ui-button--primary');
    const breakfast = within(breakfastSection()).getByRole('button', { name: 'Завтрак' });
    const lunch = within(screen.getByRole('region', { name: 'Обед' })).getByRole('button', {
      name: 'Обед',
    });
    fireEvent.click(breakfast);
    fireEvent.click(breakfast);
    fireEvent.click(lunch);
    fireEvent.click(defaultRepeat);
    expect(await screen.findByText('Завтрак добавлен')).toBeVisible();
    expect(await screen.findByText('Обед за 18.08.2026 — в дневник за 19.08.2026')).toBeVisible();
    expect(breakfast).toHaveAttribute('aria-expanded', 'false');
    expect(lunch).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledWith(
      '/api/v1/nutrition/diary/copy/meal',
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-Require-Empty-Meal': 'true' }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Отменить повтор завтрака' }));
    expect(await screen.findByText('Повтор завтрака отменён')).toBeVisible();
    expect(
      await screen.findByText('Завтрак за 18.08.2026 — в дневник за 19.08.2026'),
    ).toBeVisible();
    expect(apiMock).toHaveBeenCalledWith(`/api/v1/nutrition/diary/entries/${entry.id}~undo`, {
      method: 'DELETE',
      headers: { 'X-Diary-Entry-Version': entry.created_at },
    });
  });

  it.each([
    ['breakfast', 'Завтрак'],
    ['lunch', 'Обед'],
    ['dinner', 'Ужин'],
    ['snacks', 'Перекусы'],
  ] as const)('offers %s repeat in the collapsed meal with both dates', async (meal, label) => {
    apiMock.mockResolvedValue({
      ...makeDay([]),
      repeat_candidate: { source_date: '2026-08-12', source_meal_type: meal, entry_count: 1 },
    });
    renderDiary();
    const section = await screen.findByRole('region', { name: label });
    expect(within(section).getByRole('button', { name: label })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(
      within(section).getByText(`${label} за 12.08.2026 — в дневник за 19.08.2026`),
    ).toBeVisible();
    expect(within(section).getByTestId('nutrition-repeat-default')).toBeVisible();
    expect(screen.getAllByTestId('nutrition-repeat-default')).toHaveLength(1);
  });

  it('does not offer a repeat for an empty source', async () => {
    apiMock.mockResolvedValue({
      ...makeDay([]),
      repeat_candidate: {
        source_date: '2026-08-18',
        source_meal_type: 'breakfast',
        entry_count: 0,
      },
    });
    renderDiary();
    await screen.findByRole('region', { name: 'Завтрак' });
    expect(screen.queryByTestId('nutrition-repeat-default')).not.toBeInTheDocument();
  });

  it('retries an uncertain quick repeat with the same preview and idempotency key', async () => {
    let attempts = 0;
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?'))
        return Promise.resolve({
          ...makeDay([]),
          repeat_candidate: {
            source_date: '2026-08-18',
            source_meal_type: 'breakfast',
            entry_count: 1,
          },
        });
      if (path.endsWith('/copy/meal/preview'))
        return Promise.resolve({ preview_token: 'preview-token-1234567890' });
      if (path.endsWith('/copy/meal') && options?.method === 'POST') {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('timeout'))
          : Promise.resolve({ entries: [entry], replayed: true });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    fireEvent.click(await screen.findByTestId('nutrition-repeat-default'));
    expect(
      await screen.findByText('Не удалось проверить, добавлен ли завтрак. Попробуйте ещё раз.'),
    ).toBeVisible();
    fireEvent.click(screen.getByTestId('nutrition-repeat-default'));
    expect(await screen.findByText('Завтрак добавлен')).toBeVisible();
    const requests = apiMock.mock.calls.filter(([path]) => String(path).endsWith('/copy/meal'));
    expect(requests).toHaveLength(2);
    expect(requests[0]?.[1]).toEqual(requests[1]?.[1]);
    expect(
      apiMock.mock.calls.filter(([path]) => String(path).endsWith('/copy/meal/preview')),
    ).toHaveLength(1);
  });

  it('keeps hydration available when the food diary fails to load', async () => {
    apiMock.mockRejectedValue(new Error('Не удалось загрузить дневник'));
    renderDiary();
    expect(await screen.findByText('Не удалось загрузить дневник')).toBeVisible();
    expect(screen.getByRole('region', { name: 'Гидратация' })).toBeVisible();
    expect(screen.queryByText(/не указаны|только калории/)).not.toBeInTheDocument();
  });

  it('keeps confirmation for Yesterday inside a meal', async () => {
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.endsWith('/copy/meal/preview'))
        return Promise.resolve({
          copy_scope: 'meal',
          source_date: '2026-08-18',
          source_meal_type: 'breakfast',
          target_date: '2026-08-19',
          target_meal_type: 'breakfast',
          entries: [entry],
          preview_token: 'preview-token-1234567890',
          previewed_at: '2026-08-19T08:00:00Z',
        });
      if (path.endsWith('/copy/meal') && options?.method === 'POST')
        return Promise.resolve({ entries: [entry] });
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    const breakfast = await screen.findByRole('heading', { name: 'Завтрак' });
    const section = breakfast.closest('section') as HTMLElement;
    fireEvent.click(within(section).getByRole('button', { name: 'Завтрак' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Повторить вчера' }));
    expect(await screen.findByRole('dialog', { name: 'Повторить приём пищи' })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Подтвердить' })).toBeEnabled();
    expect(apiMock.mock.calls.filter(([path]) => String(path).endsWith('/copy/meal'))).toHaveLength(
      0,
    );
  });

  it('keeps the last-meal undo visible and allows retry after a partial failure', async () => {
    const secondEntry = { ...entry, id: 42, food_name: 'Второй продукт' };
    let logged = false;
    let secondAttempts = 0;
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?'))
        return Promise.resolve({
          ...makeDay(logged ? [entry, secondEntry] : []),
          repeat_candidate: logged
            ? null
            : { source_date: '2026-08-18', source_meal_type: 'breakfast', entry_count: 2 },
        });
      if (path.endsWith('/copy/meal/preview'))
        return Promise.resolve({ preview_token: 'preview-token-1234567890' });
      if (path.endsWith('/copy/meal') && options?.method === 'POST') {
        logged = true;
        return Promise.resolve({ entries: [entry, secondEntry] });
      }
      if (path.endsWith(`/entries/${entry.id}~undo`)) return Promise.resolve();
      if (path.endsWith(`/entries/${secondEntry.id}~undo`)) {
        secondAttempts += 1;
        if (secondAttempts === 1) return Promise.reject({ status: 409 });
        logged = false;
        return Promise.reject({ status: 404 });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    fireEvent.click(await screen.findByTestId('nutrition-repeat-default'));
    const undo = await screen.findByRole('button', { name: 'Отменить повтор завтрака' });
    await waitFor(() =>
      expect(screen.queryByTestId('nutrition-repeat-default')).not.toBeInTheDocument(),
    );
    fireEvent.click(undo);
    expect(
      await screen.findByText('Не удалось отменить повтор. Проверьте записи завтрака.'),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить отмену завтрака' }));
    expect(await screen.findByText('Повтор завтрака отменён')).toBeVisible();
    expect(secondAttempts).toBe(2);
  });

  it('starts all meals collapsed and preserves manual expand/collapse', async () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary();

    await screen.findByText('Овсяная каша');
    const breakfast = breakfastSection();
    const lunch = screen.getByRole('heading', { name: 'Обед' }).closest('section') as HTMLElement;
    const breakfastToggle = within(breakfast).getByRole('button', { name: 'Завтрак' });
    const lunchToggle = within(lunch).getByRole('button', { name: 'Обед' });

    expect(breakfastToggle).toHaveAttribute('aria-expanded', 'false');
    expect(lunchToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(breakfast).getByText('Овсяная каша')).not.toBeVisible();
    expect(
      within(lunch).queryByText('Добавьте продукт — недавние будут под рукой.'),
    ).not.toBeVisible();

    fireEvent.click(breakfastToggle);
    expect(breakfastToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(breakfast).getByText('Овсяная каша')).toBeVisible();

    fireEvent.click(lunchToggle);
    expect(lunchToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(lunch).getByText('Добавьте продукт — недавние будут под рукой.')).toBeVisible();

    fireEvent.click(breakfastToggle);
    expect(breakfastToggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(breakfast).getByText('Овсяная каша')).not.toBeVisible();
  });

  it('shows each meal’s server totals, preserving unknown values and fractional grams', async () => {
    const day = makeDay([]);
    day.meals = [
      {
        meal_type: 'breakfast',
        entries: [entry],
        totals: { ...nutrition, energy_kcal: '153', protein_g: '17.14', fat_g: '3.56' },
      },
      {
        meal_type: 'lunch',
        entries: [{ ...entry, id: 42, meal_type: 'lunch', entry_kind: 'quick_add' }],
        totals: { ...nutrition, energy_kcal: '207', protein_g: null, fat_g: '0', carbs_g: null },
      },
      {
        meal_type: 'dinner',
        entries: [{ ...entry, id: 44, meal_type: 'dinner' }],
        totals: { ...nutrition, energy_kcal: '501', protein_g: '24.5' },
      },
      {
        meal_type: 'snacks',
        entries: [{ ...entry, id: 43, meal_type: 'snacks' }],
        totals: { ...nutrition, energy_kcal: '0', protein_g: '0', fat_g: '0', carbs_g: '0' },
      },
    ];
    apiMock.mockResolvedValue(day);
    renderDiary();

    const summary = (name: string) =>
      screen.getByRole('region', { name }).querySelector('.nutrition-meal__header > div > span');
    await screen.findByRole('region', { name: 'Завтрак' });
    expect(summary('Завтрак')).toHaveTextContent('153 ккал · Б 17,1 · Ж 3,6 · У 54 г · 1 запись');
    expect(summary('Обед')).toHaveTextContent('207 ккал · Б — · Ж 0 · У — г · 1 запись');
    expect(summary('Ужин')).toHaveTextContent('501 ккал · Б 24,5 · Ж 12 · У 54 г · 1 запись');
    expect(summary('Перекусы')).toHaveTextContent('0 ккал · Б 0 · Ж 0 · У 0 г · 1 запись');

    fireEvent.click(within(breakfastSection()).getByRole('button', { name: 'Завтрак' }));
    expect(summary('Завтрак')).toHaveTextContent('Б 17,1');
  });

  it('uses Russian plural forms in compact meal summaries', async () => {
    const entries = (count: number, mealType: FoodDiaryEntry['meal_type'], idOffset: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...entry,
        id: idOffset + index,
        meal_type: mealType,
        food_name: `${mealType}-${index}`,
      }));
    const day = makeDay([]);
    day.meals = [
      { meal_type: 'breakfast', entries: entries(5, 'breakfast', 100), totals: nutrition },
      { meal_type: 'lunch', entries: entries(11, 'lunch', 200), totals: nutrition },
      { meal_type: 'dinner', entries: entries(21, 'dinner', 300), totals: nutrition },
      { meal_type: 'snacks', entries: [], totals: zeroNutrition },
    ];
    apiMock.mockResolvedValue(day);
    renderDiary();

    expect(await screen.findByText(/5 записей/)).toBeVisible();
    expect(screen.getByText(/11 записей/)).toBeVisible();
    expect(screen.getByText(/21 запись/)).toBeVisible();
  });

  it('names an intentionally empty day without ambiguous fasting terminology', async () => {
    apiMock.mockResolvedValue({
      ...makeDay([]),
      status: 'fasted',
      status_is_explicit: true,
    });
    renderDiary();

    expect(await screen.findByText('Без приёмов пищи', { selector: 'strong' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Изменить статус/ }));
    expect(screen.getByText(/только если сознательно не ели весь день/i)).toBeVisible();
    expect(screen.queryByText(/пост/i)).not.toBeInTheDocument();
  });

  it('adds a recent product and reloads the persisted diary', async () => {
    let logged = false;
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        return Promise.resolve(makeDay(logged ? [entry] : []));
      }
      if (path.startsWith('/api/v1/nutrition/foods/recent')) {
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      }
      if (path.startsWith('/api/v1/nutrition/foods/favorites')) {
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      }
      if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST') {
        logged = true;
        return Promise.resolve(entry);
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');

    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать Овсяная каша' }));
    const amount = screen.getByRole('spinbutton', { name: 'Количество' });
    fireEvent.change(amount, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в дневник' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/diary/entries',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            food_id: 7,
            amount: 2,
            amount_unit: 'serving',
            meal_type: 'breakfast',
          }),
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Овсяная каша')).toBeVisible();
    expect(
      breakfastSection().querySelector('.nutrition-meal__header > div > span'),
    ).toHaveTextContent('420 ккал · Б 18,5 · Ж 12 · У 54 г · 1 запись');
    expect(localStorage.getItem('fit_food_draft_10_2026-08-19_breakfast')).toBeNull();
  });

  it('keeps an unsaved entry edit when another product is added to the meal', async () => {
    let currentEntries = [entry];
    const addedEntry = { ...entry, id: 42, food_name: 'Второй продукт' };
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        return Promise.resolve(makeDay(currentEntries));
      }
      if (path.startsWith('/api/v1/nutrition/foods/recent')) {
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      }
      if (path.startsWith('/api/v1/nutrition/foods/favorites')) {
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      }
      if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST') {
        currentEntries = [...currentEntries, addedEntry];
        return Promise.resolve(addedEntry);
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findByText('Овсяная каша');

    fireEvent.click(within(breakfastSection()).getByRole('button', { name: 'Завтрак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Изменить Овсяная каша' }));
    const breakfast = breakfastSection();
    const draftAmount = within(breakfast).getByRole('spinbutton', { name: 'Количество' });
    fireEvent.change(draftAmount, { target: { value: '175' } });
    fireEvent.click(within(breakfast).getByRole('button', { name: /Добавить/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать Овсяная каша' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в дневник' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Второй продукт')).toBeVisible();
    expect(within(breakfastSection()).getByRole('spinbutton', { name: 'Количество' })).toHaveValue(
      175,
    );
    expect(within(breakfastSection()).getByRole('button', { name: 'Сохранить' })).toBeVisible();
  });

  it('keeps a calories-only Quick Add draft and reuses its idempotency key on retry', async () => {
    let attempts = 0;
    apiMock.mockImplementation(
      (
        path: string,
        options?: { method?: string; body?: unknown; headers?: Record<string, string> },
      ) => {
        if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
        if (path.startsWith('/api/v1/nutrition/foods/recent'))
          return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
        if (path.startsWith('/api/v1/nutrition/foods/favorites'))
          return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
        if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST') {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('Временная ошибка сети'));
          return Promise.resolve({ ...entry, entry_kind: 'quick_add', food_id: null });
        }
        throw new Error(`Unexpected API call: ${path}`);
      },
    );
    renderDiary();
    await screen.findAllByText('Пока без записей');

    fireEvent.click(screen.getByTestId('nutrition-add-product'));
    fireEvent.click(await screen.findByRole('button', { name: /Быстрый ввод/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Калории' }), {
      target: { value: '530' },
    });
    fireEvent.change(screen.getByLabelText('Время (необязательно)'), {
      target: { value: '13:25' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить запись' }));

    expect(await screen.findByText('Временная ошибка сети')).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: 'Калории' })).toHaveValue(530);
    const firstSubmission = apiMock.mock.calls.find(
      ([path, options]) => path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST',
    );
    expect(firstSubmission?.[1]).toEqual(
      expect.objectContaining({
        body: expect.objectContaining({
          quick_add: {
            name: null,
            nutrition_source: 'manual',
            energy_kcal: 530,
            protein_g: null,
            fat_g: null,
            carbs_g: null,
          },
          logged_at: '13:25',
        }),
        headers: { 'Idempotency-Key': expect.any(String) },
      }),
    );
    const requestId = firstSubmission?.[1]?.headers?.['Idempotency-Key'];

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(attempts).toBe(2));
    const submissions = apiMock.mock.calls.filter(
      ([path, options]) => path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST',
    );
    expect(submissions[1]?.[1]?.headers?.['Idempotency-Key']).toBe(requestId);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('updates just the missing protein of the original snack and retries without a POST', async () => {
    const day = snackDay(null, null, null, false);
    const snack = day.meals[3]!.entries[0]!;
    snack.nutrition_source = 'manual';
    let attempts = 0;
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (options?.method === 'PATCH') {
        attempts++;
        if (attempts === 1) throw new Error('offline');
        snack.nutrition.protein_g = '24.000';
        return snack;
      }
      return day;
    });
    renderDiary();
    fireEvent.click(await screen.findByRole('button', { name: /В перекусе не указаны/ }));
    const edit = screen.getByRole('button', { name: 'Изменить Перекус после прогулки' });
    fireEvent.click(edit);
    expect(screen.getByLabelText('Калории, ккал')).toHaveValue(320);
    const protein = screen.getByLabelText('Белки, г');
    expect(protein).toHaveFocus();
    expect(protein).toHaveValue(null);
    fireEvent.change(protein, { target: { value: '24' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сохранить');
    expect(protein).toHaveValue(24);
    const form = screen.getByRole('form', { name: /Изменить КБЖУ/ });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(form).not.toBeInTheDocument());
    const writes = apiMock.mock.calls.filter(
      ([, options]) => options?.method === 'PATCH' || options?.method === 'POST',
    );
    const request = [
      '/api/v1/nutrition/diary/entries/41',
      {
        method: 'PATCH',
        body: { quick_add: { expected_version: snack.updated_at, protein_g: '24' } },
      },
    ];
    expect(writes).toEqual([request, request]);
    expect(screen.getByRole('button', { name: 'Изменить Перекус после прогулки' })).toHaveFocus();
  });

  it('keeps unknown and zero distinct, cancels cleanly and blocks a stale edit', async () => {
    let day = snackDay('0.000', null, null, true);
    day.meals[3]!.entries[0]!.nutrition_source = 'manual';
    apiMock.mockImplementation(async () => day);
    const { queryClient } = renderDiary();
    fireEvent.click(await screen.findByRole('button', { name: /В перекусе не указаны/ }));
    const edit = () =>
      fireEvent.click(screen.getByRole('button', { name: 'Изменить Перекус после прогулки' }));
    edit();
    expect(screen.getByLabelText('Белки, г')).toHaveValue(0);
    fireEvent.change(screen.getByLabelText('Жиры, г'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    edit();
    expect(screen.getByLabelText('Жиры, г')).toHaveValue(null);
    day = structuredClone(day);
    day.meals[3]!.entries[0]!.updated_at = '2026-08-19T08:13:00Z';
    await act(async () => queryClient.refetchQueries({ queryKey: ['nutrition', 'diary'] }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Запись уже изменилась');
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    expect(apiMock.mock.calls.some(([, options]) => options?.method === 'PATCH')).toBe(false);
  });

  it('submits a restaurant estimate with partial macros without inventing zeros', async () => {
    apiMock.mockImplementation(
      (
        path: string,
        options?: { method?: string; body?: unknown; headers?: Record<string, string> },
      ) => {
        if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
        if (path.startsWith('/api/v1/nutrition/foods/recent'))
          return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
        if (path.startsWith('/api/v1/nutrition/foods/favorites'))
          return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
        if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST') {
          return Promise.resolve({
            ...entry,
            entry_kind: 'quick_add',
            food_id: null,
            food_name: 'Ресторанная оценка',
            nutrition_source: 'restaurant',
            nutrition_confidence: 'partial',
            nutrition: {
              energy_kcal: '680.00',
              protein_g: '24.000',
              fat_g: null,
              carbs_g: null,
              fiber_g: null,
            },
          });
        }
        throw new Error(`Unexpected API call: ${path}`);
      },
    );
    renderDiary();
    await screen.findAllByText('Пока без записей');

    fireEvent.click(screen.getByTestId('nutrition-add-product'));
    fireEvent.click(await screen.findByRole('button', { name: /Быстрый ввод/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Калории' }), {
      target: { value: '680' },
    });
    fireEvent.change(screen.getByRole('combobox', { name: 'Источник оценки' }), {
      target: { value: 'restaurant' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Белки' }), {
      target: { value: '24' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить запись' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const submission = apiMock.mock.calls.find(
      ([path, request]) => path === '/api/v1/nutrition/diary/entries' && request?.method === 'POST',
    );
    expect(submission?.[1]?.body).toEqual(
      expect.objectContaining({
        quick_add: {
          name: null,
          nutrition_source: 'restaurant',
          energy_kcal: 680,
          protein_g: 24,
          fat_g: null,
          carbs_g: null,
        },
      }),
    );
  });

  it('marks a populated day complete only after explicit confirmation', async () => {
    let complete = false;
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        return Promise.resolve({
          ...makeDay(),
          status: complete ? 'complete' : 'incomplete',
          status_is_explicit: complete,
        });
      }
      if (path === '/api/v1/nutrition/diary/status' && options?.method === 'PUT') {
        complete = true;
        return Promise.resolve({ ...makeDay(), status: 'complete', status_is_explicit: true });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    const toggle = await screen.findByRole('button', { name: /Изменить статус/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'День заполнен' })).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('День не подтверждён', { selector: 'strong' })).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'День заполнен' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/v1/nutrition/diary/status', {
        method: 'PUT',
        body: { diary_date: '2026-08-19', status: 'complete' },
      }),
    );
    expect(await screen.findByText('День подтверждён')).toBeVisible();
  });

  it('keeps a failed status action available for retry without claiming success', async () => {
    let attempts = 0;
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        return Promise.resolve(
          attempts > 1 ? { ...makeDay(), status: 'complete', status_is_explicit: true } : makeDay(),
        );
      }
      if (path === '/api/v1/nutrition/diary/status' && options?.method === 'PUT') {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('Нет соединения'))
          : Promise.resolve({ ...makeDay(), status: 'complete', status_is_explicit: true });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    const toggle = await screen.findByRole('button', { name: /Изменить статус/ });
    fireEvent.click(toggle);
    expect(apiMock.mock.calls.some(([path]) => path === '/api/v1/nutrition/diary/status')).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'День заполнен' }));
    expect(await screen.findByText('Нет соединения')).toBeVisible();
    expect(screen.getByText('День не подтверждён')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('День подтверждён')).toBeVisible();
    const requests = apiMock.mock.calls.filter(
      ([path]) => path === '/api/v1/nutrition/diary/status',
    );
    expect(requests).toHaveLength(2);
    expect(requests[1]?.[1]?.body).toEqual({ diary_date: '2026-08-19', status: 'complete' });
  });

  it('keeps a pending result on its original date after the day changes', async () => {
    let finish: (day: FoodDiaryDay) => void = () => {};
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        const date = new URL(path, 'http://localhost').searchParams.get('diary_date');
        return Promise.resolve({ ...makeDay(), diary_date: date ?? '2026-08-19' });
      }
      if (path === '/api/v1/nutrition/diary/status' && options?.method === 'PUT') {
        return new Promise<FoodDiaryDay>((resolve) => {
          finish = resolve;
        });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    fireEvent.click(await screen.findByRole('button', { name: /Изменить статус/ }));
    expect(screen.getByRole('button', { name: 'Без приёмов пищи' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'День заполнен' }));
    fireEvent.click(screen.getByRole('button', { name: /четверг, 20 августа/i }));
    await waitFor(() => expect(screen.getByText('Гидратация за 2026-08-20')).toBeVisible());
    await act(async () => finish({ ...makeDay(), status: 'complete', status_is_explicit: true }));
    expect(screen.getByText('День не подтверждён')).toBeVisible();
    expect(screen.queryByText('День подтверждён')).not.toBeInTheDocument();
  });

  it.each([
    ['complete', true, 'День подтверждён', 'Изменить'],
    ['incomplete', false, 'День не подтверждён', 'Отметить'],
    ['incomplete', true, 'Отмечен как частичный', 'Изменить'],
    ['fasted', true, 'Без приёмов пищи', 'Изменить отметку'],
    ['unlogged', false, 'Нет записей о еде', 'Отметить'],
  ] as const)(
    'shows %s status with explicitness',
    async (status, explicit, label, confirmation) => {
      apiMock.mockResolvedValue({
        ...makeDay(),
        ...(status === 'unlogged' || status === 'fasted' ? { meals: [] } : {}),
        status,
        status_is_explicit: explicit,
      });
      renderDiary();
      const toggle = await screen.findByRole('button', { name: /Изменить статус/ });
      expect(toggle).toHaveTextContent(label);
      expect(toggle).toHaveTextContent(confirmation);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    },
  );

  it('keeps status actions disabled in read-only mode', async () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary({ readOnlyEntries: true });
    fireEvent.click(await screen.findByRole('button', { name: /Подробнее/ }));
    expect(screen.getByRole('button', { name: 'День заполнен' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Заполнен частично' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Без приёмов пищи' })).toBeDisabled();
    expect(apiMock.mock.calls.some(([path]) => path === '/api/v1/nutrition/diary/status')).toBe(
      false,
    );
  });

  it('does not permit status changes in demo mode even when entries are editable', async () => {
    apiMock.mockResolvedValue(makeDay());
    renderDiary({ demoSafeMode: true });
    fireEvent.click(await screen.findByRole('button', { name: /Подробнее/ }));
    expect(screen.getByRole('button', { name: 'День заполнен' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Заполнен частично' })).toBeDisabled();
  });

  it('tracks an explicit incomplete-day confirmation without diary details', async () => {
    const analyticsEvents: ProductEventEnvelope[] = [];
    const listener = (event: Event) => {
      analyticsEvents.push((event as CustomEvent<ProductEventEnvelope>).detail);
    };
    window.addEventListener(PRODUCT_EVENT_NAME, listener);
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay());
      if (path === '/api/v1/nutrition/diary/status' && options?.method === 'PUT') {
        return Promise.resolve({ ...makeDay(), status_is_explicit: true });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });

    renderDiary();
    fireEvent.click(await screen.findByRole('button', { name: /Изменить статус/ }));
    expect(screen.getByText('День не подтверждён', { selector: 'strong' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Заполнен частично' }));

    await waitFor(() =>
      expect(
        analyticsEvents.filter((event) => event.name === 'nutrition_incomplete_day_confirmed'),
      ).toHaveLength(1),
    );
    expect(analyticsEvents.at(-1)).not.toHaveProperty('diary_date');
    expect(analyticsEvents.at(-1)).not.toHaveProperty('energy_kcal');
    window.removeEventListener(PRODUCT_EVENT_NAME, listener);
  });

  it('keeps the quantity draft through a recoverable failure and remount', async () => {
    apiMock.mockImplementation((path: string, options?: { method?: string }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent')) {
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      }
      if (path.startsWith('/api/v1/nutrition/foods/favorites')) {
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      }
      if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST') {
        return Promise.reject(new Error('Соединение прервано'));
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    const first = renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать Овсяная каша' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Количество' }), {
      target: { value: '2.5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в дневник' }));

    expect(await screen.findByText('Соединение прервано')).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: 'Количество' })).toHaveValue(2.5);
    const storedDraft = JSON.parse(
      localStorage.getItem('fit_food_draft_10_2026-08-19_breakfast') ?? '{}',
    );
    expect(storedDraft.food).toEqual({
      id: 7,
      name: 'Овсяная каша',
      brand: null,
      food_type: 'system',
      energy_kcal_per_100g: '420.00',
      protein_g_per_100g: '18.500',
      fat_g_per_100g: '12.000',
      carbs_g_per_100g: '54.000',
      nutrition_basis_kind: 'per_100_g',
      nutrition_basis_unit: 'g',
      standard_serving_weight_g: '50.000',
      catalog_quality: 'verified',
    });
    expect(storedDraft.food).not.toHaveProperty('barcode');
    expect(storedDraft.food).not.toHaveProperty('last_used_at');
    first.unmount();

    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    expect(await screen.findByRole('spinbutton', { name: 'Количество' })).toHaveValue(2.5);
    expect(screen.getByRole('heading', { name: 'Овсяная каша' })).toBeVisible();
  });

  it('edits and deletes an entry with explicit confirmation', async () => {
    let currentEntries = [entry];
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        const day = makeDay(currentEntries);
        day.meals[0]!.totals = currentEntries[0]?.nutrition ?? zeroNutrition;
        return Promise.resolve(day);
      }
      if (path.endsWith('/entries/41') && options?.method === 'PATCH') {
        currentEntries = [
          {
            ...entry,
            amount: '150.000',
            weight_g: '150.000',
            nutrition: { ...nutrition, energy_kcal: '630', protein_g: '27.75' },
          },
        ];
        return Promise.resolve(currentEntries[0]);
      }
      if (path.endsWith('/entries/41') && options?.method === 'DELETE') {
        currentEntries = [];
        return Promise.resolve(undefined);
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findByText('Овсяная каша');

    fireEvent.click(within(breakfastSection()).getByRole('button', { name: 'Завтрак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Изменить Овсяная каша' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Количество' }), {
      target: { value: '150' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/diary/entries/41',
        expect.objectContaining({ method: 'PATCH', body: { amount: 150, amount_unit: 'g' } }),
      ),
    );
    await waitFor(() =>
      expect(
        breakfastSection().querySelector('.nutrition-meal__header > div > span'),
      ).toHaveTextContent('630 ккал · Б 27,8 · Ж 12 · У 54 г · 1 запись'),
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Удалить Овсяная каша' }));
    const confirmDialog = await screen.findByRole('dialog', { name: 'Удалить запись?' });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Удалить' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/v1/nutrition/diary/entries/41', {
        method: 'DELETE',
      }),
    );
    await waitFor(() => expect(screen.queryByText('Овсяная каша')).not.toBeInTheDocument());
    expect(
      breakfastSection().querySelector('.nutrition-meal__header > div > span'),
    ).toHaveTextContent('Пока без записей');
  });

  it('retries the day and keeps favorites usable when recent products fail', async () => {
    let diaryAttempts = 0;
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) {
        diaryAttempts += 1;
        return diaryAttempts === 1
          ? Promise.reject(new Error('Дневник недоступен'))
          : Promise.resolve(makeDay([]));
      }
      if (path.startsWith('/api/v1/nutrition/foods/recent')) {
        return Promise.reject(new Error('Недавние недоступны'));
      }
      if (path.startsWith('/api/v1/nutrition/foods/favorites')) {
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();

    expect(await screen.findByText('Дневник недоступен')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    expect(
      await screen.findByText('Локальный каталог сейчас не ответил. Попробуйте снова.'),
    ).toBeVisible();
    fireEvent.click(screen.getByText('Каталог и фильтры', { exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Избранное' }));
    expect(await screen.findByRole('button', { name: 'Выбрать Овсяная каша' })).toBeVisible();
  });

  it('ignores a stale local search and keeps an unavailable external provider optional', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let staleSignal: AbortSignal | undefined;
    apiMock.mockImplementation((path: string, options?: { signal?: AbortSignal }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      const decoded = decodeURIComponent(path);
      if (decoded.includes('q=ов&')) {
        staleSignal = options?.signal;
        return new Promise(() => undefined);
      }
      if (decoded.includes('q=тофу') && decoded.includes('include_external=true')) {
        return Promise.resolve({
          items: [],
          external_items: [],
          total: 0,
          limit: 20,
          offset: 0,
          provider_status: 'unavailable',
        });
      }
      if (decoded.includes('q=тофу')) {
        return Promise.resolve({
          items: [],
          external_items: [],
          total: 0,
          limit: 20,
          offset: 0,
          provider_status: 'not_requested',
        });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    const search = screen.getByRole('searchbox', { name: 'Найти продукт' });
    fireEvent.change(search, { target: { value: 'ов' } });
    await act(() => vi.advanceTimersByTimeAsync(250));
    await waitFor(() => expect(staleSignal).toBeDefined());
    fireEvent.change(search, { target: { value: 'тофу' } });
    await act(() => vi.advanceTimersByTimeAsync(250));

    await waitFor(() => expect(staleSignal?.aborted).toBe(true));
    expect(
      await screen.findByText(
        'Внешний каталог временно недоступен. Локальные продукты продолжают работать.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/429|timeout/i)).not.toBeInTheDocument();
  });

  it('automatically shows real external matches when the local search is empty', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const importedFood: Food = {
      ...food,
      id: 82,
      name: 'Nutella hazelnut spread',
      brand: 'Ferrero',
      barcode: '3017620422003',
      food_type: 'user',
      is_favorite: false,
      standard_serving_weight_g: null,
    };
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      const decoded = decodeURIComponent(path);
      if (decoded.includes('q=нутелла') && decoded.includes('include_external=true')) {
        return Promise.resolve({
          items: [],
          external_items: [
            {
              name: 'Nutella hazelnut spread',
              brand: 'Ferrero',
              barcode: '3017620422003',
              energy_kcal_per_100g: '539.00',
              protein_g_per_100g: '6.300',
              fat_g_per_100g: '30.900',
              carbs_g_per_100g: '57.500',
              fiber_g_per_100g: null,
              standard_serving_amount: null,
              standard_serving_unit: null,
              standard_serving_weight_g: null,
              external_id: '3017620422003',
              source: {
                provider: 'open_food_facts',
                attribution: 'Open Food Facts contributors',
                source_url: 'https://world.openfoodfacts.org/product/3017620422003',
                license: 'ODbL-1.0',
                license_url: 'https://opendatacommons.org/licenses/odbl/1-0/',
              },
            },
          ],
          total: 0,
          limit: 20,
          offset: 0,
          provider_status: 'available',
        });
      }
      if (decoded.includes('q=нутелла')) {
        return Promise.resolve({
          items: [],
          external_items: [],
          total: 0,
          limit: 20,
          offset: 0,
          provider_status: 'not_requested',
        });
      }
      if (path === '/api/v1/nutrition/foods' && options?.method === 'POST') {
        return Promise.resolve(importedFood);
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    const nameSearch = screen.getByRole('searchbox', { name: 'Найти продукт' });
    expect(screen.queryByRole('button', { name: /штрихкод/i })).not.toBeInTheDocument();
    fireEvent.change(nameSearch, {
      target: { value: 'нутелла' },
    });
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(await screen.findByText('Nutella hazelnut spread')).toBeVisible();
    expect(screen.getByText(/Ferrero/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Источник' })).toHaveAttribute(
      'href',
      'https://world.openfoodfacts.org/product/3017620422003',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать продукт' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/foods',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            name: 'Nutella hazelnut spread',
            brand: 'Ferrero',
            barcode: '3017620422003',
            energy_kcal_per_100g: '539.00',
          }),
        }),
      ),
    );
    expect(await screen.findByRole('heading', { name: 'Nutella hazelnut spread' })).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: 'Количество' })).toHaveValue(100);
  });

  it('supplements local search with a generic no-barcode result during partial provider failure', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const localFood: Food = { ...food, id: 91, name: 'Рис домашний' };
    const importedFood: Food = {
      ...food,
      id: 92,
      name: 'Рис белый приготовленный, без добавления масла',
      brand: null,
      barcode: null,
      food_type: 'user',
      is_favorite: false,
      standard_serving_weight_g: null,
    };
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      const decoded = decodeURIComponent(path);
      if (decoded.includes('q=рис') && decoded.includes('include_external=true')) {
        return Promise.resolve({
          items: [localFood],
          external_items: [
            {
              name: 'Рис белый приготовленный, без добавления масла',
              brand: null,
              barcode: null,
              energy_kcal_per_100g: '130.00',
              protein_g_per_100g: '2.700',
              fat_g_per_100g: '0.300',
              carbs_g_per_100g: '28.000',
              fiber_g_per_100g: '0.400',
              standard_serving_amount: null,
              standard_serving_unit: null,
              standard_serving_weight_g: null,
              external_id: '2708360',
              source: {
                provider: 'usda_fdc',
                attribution: 'U.S. Department of Agriculture, FoodData Central',
                source_url: 'https://fdc.nal.usda.gov/fdc-app.html#/food-details/2708360/nutrients',
                license: 'CC0-1.0',
                license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
              },
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
          provider_status: 'available',
          provider_statuses: [
            { provider: 'open_food_facts', status: 'unavailable', result_count: 0 },
            { provider: 'usda_fdc', status: 'available', result_count: 1 },
          ],
        });
      }
      if (decoded.includes('q=рис')) {
        return Promise.resolve({
          items: [localFood],
          external_items: [],
          total: 1,
          limit: 20,
          offset: 0,
          provider_status: 'not_requested',
          provider_statuses: [],
        });
      }
      if (path === '/api/v1/nutrition/foods' && options?.method === 'POST') {
        return Promise.resolve(importedFood);
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Найти продукт' }), {
      target: { value: 'рис' },
    });
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(await screen.findByRole('button', { name: 'Выбрать Рис домашний' })).toBeVisible();
    expect(await screen.findByText('Рис белый приготовленный, без добавления масла')).toBeVisible();
    expect(
      screen.getByText(
        'Часть внешних источников временно недоступна; показаны результаты остальных.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/штрихкод отсутствует/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать продукт' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/foods',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            barcode: null,
            external_source: expect.objectContaining({
              provider: 'usda_fdc',
              external_id: '2708360',
              license: 'CC0-1.0',
            }),
          }),
        }),
      ),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Рис белый приготовленный, без добавления масла',
      }),
    ).toBeVisible();
  });

  it('does not query an external provider for an exact complete local name match', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      const decoded = decodeURIComponent(path);
      if (decoded.includes('q=овсяная каша') && decoded.includes('include_external=true')) {
        throw new Error('External lookup must not run for an exact local hit');
      }
      if (decoded.includes('q=овсяная каша')) {
        return Promise.resolve({
          items: [food],
          external_items: [],
          total: 1,
          limit: 20,
          offset: 0,
          provider_status: 'not_requested',
          provider_statuses: [],
        });
      }
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Найти продукт' }), {
      target: { value: 'овсяная каша' },
    });
    await act(() => vi.advanceTimersByTimeAsync(250));

    expect(await screen.findByRole('button', { name: 'Выбрать Овсяная каша' })).toBeVisible();
    expect(
      apiMock.mock.calls.some(([path]) => String(path).includes('include_external=true')),
    ).toBe(false);
  });

  it('validates and creates an own food before selecting its serving', async () => {
    const ownFood = {
      ...food,
      id: 81,
      name: 'Домашний хлеб',
      food_type: 'user' as const,
      is_favorite: false,
      standard_serving_weight_g: '35.000',
    };
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path === '/api/v1/nutrition/foods' && options?.method === 'POST')
        return Promise.resolve(ownFood);
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.click(screen.getByRole('button', { name: /Ввести вручную/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать продукт' }));
    expect(await screen.findByText('Введите название продукта')).toBeVisible();
    expect(apiMock).not.toHaveBeenCalledWith('/api/v1/nutrition/foods', expect.anything());

    fireEvent.change(screen.getByRole('textbox', { name: 'Название *' }), {
      target: { value: 'Домашний хлеб' },
    });
    for (const [name, value] of [
      ['Калории *', '240'],
      ['Белки *', '8'],
      ['Жиры *', '3'],
      ['Углеводы *', '45'],
      ['Вес одной порции', '35'],
    ]) {
      fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value } });
    }
    fireEvent.click(screen.getByRole('button', { name: 'Создать продукт' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/foods',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            name: 'Домашний хлеб',
            standard_serving_amount: 1,
            standard_serving_unit: 'serving',
            standard_serving_weight_g: 35,
          }),
        }),
      ),
    );
    expect(await screen.findByRole('heading', { name: 'Домашний хлеб' })).toBeVisible();
    expect(screen.getByRole('spinbutton', { name: 'Количество' })).toHaveValue(1);
  });

  it('uses recipe totals and adds an explicit gram serving to the diary', async () => {
    const recipe = {
      id: 9,
      name: 'Омлет с сыром',
      ingredients: [
        {
          id: 1,
          position: 0,
          food_id: 7,
          food_name: 'Яйцо',
          food_brand: null,
          amount: '180.000',
          amount_unit: 'g' as const,
          weight_g: '180.000',
          serving_amount: null,
          serving_unit: null,
          serving_weight_g: null,
          nutrition,
        },
      ],
      ingredients_weight_g: '180.000',
      final_weight_g: '160.000',
      effective_weight_g: '160.000',
      totals: nutrition,
      nutrients_per_100g: {
        energy_kcal_per_100g: '262.50',
        protein_g_per_100g: '11.563',
        fat_g_per_100g: '7.500',
        carbs_g_per_100g: '33.750',
        fiber_g_per_100g: '4.375',
      },
      created_at: '2026-08-19T08:00:00Z',
      updated_at: '2026-08-19T08:00:00Z',
    };
    apiMock.mockImplementation((path: string, options?: { method?: string; body?: unknown }) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/recipes'))
        return Promise.resolve({ items: [recipe], total: 1, limit: 50, offset: 0 });
      if (path === '/api/v1/nutrition/diary/entries' && options?.method === 'POST')
        return Promise.resolve(entry);
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Рецепты' }));
    expect(await screen.findByText(/1 продуктов · 160 г/)).toBeVisible();
    expect(screen.getByText(/263 ккал/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить рецепт Омлет с сыром' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Порция готового блюда, г' }), {
      target: { value: '140' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в дневник' }));
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith(
        '/api/v1/nutrition/diary/entries',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({ recipe_id: 9, amount: 140, amount_unit: 'g' }),
        }),
      ),
    );
  });

  it('copies a product with an explicit target and blocks double submit', async () => {
    const targetDate = dateInputValue(new Date(), 'Europe/Moscow');
    let resolveCopy: ((value: unknown) => void) | undefined;
    const copyPromise = new Promise((resolve) => {
      resolveCopy = resolve;
    });
    apiMock.mockImplementation(
      (
        path: string,
        options?: { method?: string; body?: unknown; headers?: Record<string, string> },
      ) => {
        if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay());
        if (path.endsWith('/copy/product/preview') && options?.method === 'POST') {
          return Promise.resolve({
            copy_scope: 'product',
            source_date: '2026-08-19',
            source_meal_type: 'breakfast',
            target_date: targetDate,
            target_meal_type: 'breakfast',
            entries: [entry],
            preview_token: 'preview-token-1234567890',
            previewed_at: '2026-08-19T08:00:00Z',
          });
        }
        if (path.endsWith('/copy/product') && options?.method === 'POST') return copyPromise;
        throw new Error(`Unexpected API call: ${path}`);
      },
    );
    renderDiary();
    await screen.findByText('Овсяная каша');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: 'Завтрак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Повторить Овсяная каша' }));
    expect(await screen.findByText('Овсяная каша', { selector: 'dd' })).toBeVisible();
    const submit = await screen.findByRole('button', { name: 'Подтвердить' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() =>
      expect(
        apiMock.mock.calls.filter(([path]) => String(path).endsWith('/copy/product')),
      ).toHaveLength(1),
    );
    const [, request] = apiMock.mock.calls.find(([path]) =>
      String(path).endsWith('/copy/product'),
    )!;
    expect(request).toEqual(
      expect.objectContaining({
        headers: { 'Idempotency-Key': expect.any(String) },
        body: {
          source_date: '2026-08-19',
          target_date: targetDate,
          source_entry_id: 41,
          source_meal_type: 'breakfast',
          target_meal_type: 'breakfast',
          preview_token: 'preview-token-1234567890',
        },
      }),
    );
    resolveCopy?.({
      copy_scope: 'product',
      source_date: '2026-08-19',
      source_meal_type: 'breakfast',
      target_date: targetDate,
      target_meal_type: 'breakfast',
      entries: [entry],
      replayed: false,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('reuses the same repeat idempotency key after a recoverable network failure', async () => {
    const targetDate = dateInputValue(new Date(), 'Europe/Moscow');
    let attempts = 0;
    apiMock.mockImplementation(
      (
        path: string,
        options?: { method?: string; body?: unknown; headers?: Record<string, string> },
      ) => {
        if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay());
        if (path.endsWith('/copy/product/preview') && options?.method === 'POST') {
          return Promise.resolve({
            copy_scope: 'product',
            source_date: '2026-08-19',
            source_meal_type: 'breakfast',
            target_date: targetDate,
            target_meal_type: 'breakfast',
            entries: [entry],
            preview_token: 'preview-token-1234567890',
            previewed_at: '2026-08-19T08:00:00Z',
          });
        }
        if (path.endsWith('/copy/product') && options?.method === 'POST') {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('Соединение прервано'));
          return Promise.resolve({
            copy_scope: 'product',
            source_date: '2026-08-19',
            source_meal_type: 'breakfast',
            target_date: targetDate,
            target_meal_type: 'breakfast',
            entries: [entry],
            replayed: true,
          });
        }
        throw new Error(`Unexpected API call: ${path}`);
      },
    );

    renderDiary();
    await screen.findByText('Овсяная каша');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: 'Завтрак' }));
    fireEvent.click(screen.getByRole('button', { name: 'Повторить Овсяная каша' }));
    expect(await screen.findByText('Овсяная каша', { selector: 'dd' })).toBeVisible();
    fireEvent.click(await screen.findByRole('button', { name: 'Подтвердить' }));
    await waitFor(() => expect(attempts).toBe(1));

    const firstSubmission = apiMock.mock.calls.find(([path]) =>
      String(path).endsWith('/copy/product'),
    );
    const requestId = firstSubmission?.[1]?.headers?.['Idempotency-Key'];
    expect(requestId).toEqual(expect.any(String));

    fireEvent.click(await screen.findByRole('button', { name: /^Повторить$/ }));
    await waitFor(() => expect(attempts).toBe(2));
    const submissions = apiMock.mock.calls.filter(([path]) =>
      String(path).endsWith('/copy/product'),
    );
    expect(submissions[1]?.[1]?.headers?.['Idempotency-Key']).toBe(requestId);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps barcode lookup out of the primary add paths', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    expect(screen.getByRole('button', { name: 'По фото этикетки' })).toBeVisible();
    expect(screen.getByRole('searchbox', { name: 'Найти продукт' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ввести вручную' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /штрихкод/i })).not.toBeInTheDocument();
  });

  it('keeps the manual and photo entry paths separate from catalog search', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [food], total: 1, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    expect(screen.getByRole('button', { name: 'По фото этикетки' })).toBeVisible();
    expect(screen.getByRole('searchbox', { name: 'Найти продукт' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ввести вручную' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /штрихкод/i })).not.toBeInTheDocument();
  });

  it('keeps camera controls out of the primary add flow', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith('/api/v1/nutrition/diary?')) return Promise.resolve(makeDay([]));
      if (path.startsWith('/api/v1/nutrition/foods/recent'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      if (path.startsWith('/api/v1/nutrition/foods/favorites'))
        return Promise.resolve({ items: [], total: 0, limit: 12, offset: 0 });
      throw new Error(`Unexpected API call: ${path}`);
    });
    renderDiary();
    await screen.findAllByText('Пока без записей');
    fireEvent.click(within(breakfastSection()).getByRole('button', { name: /Добавить/ }));
    expect(screen.getByRole('button', { name: 'По фото этикетки' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /камера|штрихкод/i })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Найти продукт' })).toBeVisible();
  });
});
