import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { RecipeBrowser } from '../../../../src/features/nutrition/RecipeBrowser';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/shared/api/client', () => ({ api: apiMock }));
afterEach(cleanup);

it('показывает остаток партии и запрещает выбор закончившейся порции', async () => {
  const select = vi.fn();
  const batch = {
    ingredients: [],
    batch_basis: 'dry',
    final_weight_g: '840',
    effective_weight_g: '840',
    nutrients_per_100g: {
      energy_kcal_per_100g: '40',
      protein_g_per_100g: '1',
      fat_g_per_100g: '2',
      carbs_g_per_100g: '3',
    },
  };
  apiMock.mockResolvedValue({
    items: [
      { ...batch, id: 1, name: 'Рис', remaining_weight_g: '0' },
      { ...batch, id: 2, name: 'Гречка', remaining_weight_g: '12.125' },
    ],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeedbackProvider>
        <RecipeBrowser onSelect={select} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: 'Добавить рецепт Рис' })).toBeDisabled();
  expect(screen.getByText('Осталось 12,125 г')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Изменить' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Добавить рецепт Гречка' }));
  expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
  fireEvent.click(screen.getByRole('button', { name: 'Новый рецепт' }));
  fireEvent.change(screen.getByLabelText('Основа расчёта'), { target: { value: 'dry' } });
  expect(screen.getByRole('button', { name: 'Сохранить партию' })).toBeVisible();
});
