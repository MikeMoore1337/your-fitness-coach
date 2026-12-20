import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrainingBlockComparison } from '../../../../src/features/programs/TrainingBlockComparison';
import type { TrainingBlock } from '../../../../src/features/programs/programHistory';
import type { ApiSchemas } from '../../../../src/shared/api/types';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/shared/api/client', () => ({ api }));

type Comparison = ApiSchemas['TrainingBlockComparisonResponse'];

function block(id: number, month: string): TrainingBlock {
  return {
    id,
    user_program_id: 7,
    title: `Блок ${id}`,
    start_date: `2026-${month}-01`,
    end_date: `2026-${month}-14`,
    duration_days: 14,
    purpose: 'Силовая база',
    priority_muscle_ids: [],
    is_deload: false,
    status: 'completed',
    created_at: '2026-01-01T00:00:00',
  };
}

function summary(id: number, sets: number, volume: number) {
  const item = block(id, String(id + 7).padStart(2, '0'));
  return {
    block_id: id,
    title: item.title,
    start_date: item.start_date,
    end_date: item.end_date,
    completed_workout_count: 6,
    working_session_count: 6,
    unverified_workout_count: 0,
    working_set_count: sets,
    volume_recorded_set_count: sets,
    external_load_volume_kg: volume,
  };
}

const comparable: Comparison = {
  baseline: summary(2, 36, 3200),
  comparison: summary(3, 40, 3560),
  comparable: true,
  volume_comparable: true,
  reason_keys: [],
  working_set_count_change: 4,
  external_load_volume_kg_change: 360,
};

function mount(blocks: TrainingBlock[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TrainingBlockComparison programId={7} blocks={blocks} />
    </QueryClientProvider>,
  );
}

describe('TrainingBlockComparison', () => {
  beforeEach(() => api.mockReset());

  it('only compares completed blocks and refreshes the selected pair without stale deltas', async () => {
    api.mockResolvedValueOnce(comparable).mockResolvedValueOnce({
      ...comparable,
      baseline: summary(1, 21, 1000),
      comparison: summary(2, 36, 3200),
      comparable: false,
      volume_comparable: false,
      reason_keys: ['different_duration'],
      working_set_count_change: null,
      external_load_volume_kg_change: null,
    });
    mount([
      block(1, '08'),
      block(2, '09'),
      block(3, '10'),
      { ...block(4, '11'), status: 'active' },
    ]);
    expect(await screen.findByText('Сопоставимые блоки')).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith(
      '/api/v1/programs/assigned/7/blocks/comparison?baseline_block_id=2&comparison_block_id=3',
    );
    expect(screen.getByText('+360 кг')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Следующий блок')).queryByText('Блок 4')).toBeNull();
    fireEvent.change(screen.getByLabelText('Исходный блок'), { target: { value: '1' } });
    expect(await screen.findByText('Блоки несопоставимы')).toBeInTheDocument();
    expect(api).toHaveBeenLastCalledWith(
      '/api/v1/programs/assigned/7/blocks/comparison?baseline_block_id=1&comparison_block_id=2',
    );
    expect(screen.queryByText('+360 кг')).not.toBeInTheDocument();
    expect(screen.getByText(/разная длительность/i)).toBeInTheDocument();
  });

  it('does not request a comparison without two completed blocks', () => {
    mount([block(1, '08'), { ...block(2, '09'), status: 'planned' }]);
    expect(screen.getByText('Пока нечего сравнивать')).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
  });

  it('shows incomplete volume without fabricating a delta', async () => {
    api.mockResolvedValue({
      ...comparable,
      comparison: { ...comparable.comparison, volume_recorded_set_count: 34 },
      volume_comparable: false,
      external_load_volume_kg_change: null,
    });
    mount([block(2, '09'), block(3, '10')]);
    expect(await screen.findByText('Объём записан не полностью')).toBeInTheDocument();
    expect(screen.getByText(/34 из 40/)).toBeInTheDocument();
    expect(screen.queryByText('+360 кг')).not.toBeInTheDocument();
    expect(screen.getByText('+4')).toBeInTheDocument();
  });
});
