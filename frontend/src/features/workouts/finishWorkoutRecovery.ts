import type { QueryClient } from '@tanstack/react-query';
import type { Workout } from '../../shared/api/types';

export async function reconcileFinishedWorkout(
  queryClient: QueryClient,
  completedWorkout: Workout,
  clearLocalState: () => Promise<void>,
): Promise<void> {
  await clearLocalState();
  await queryClient.cancelQueries({ queryKey: ['workout', 'today'], exact: true });
  await queryClient.invalidateQueries({
    queryKey: ['workout'],
    predicate: (query) => !(query.queryKey.length === 2 && query.queryKey[1] === 'today'),
  });
  await queryClient.invalidateQueries({ queryKey: ['weekly-check-ins'] });
  queryClient.setQueryData(['workout', 'today'], completedWorkout);
  await queryClient.invalidateQueries({
    queryKey: ['workout', 'today'],
    exact: true,
    refetchType: 'none',
  });
}
