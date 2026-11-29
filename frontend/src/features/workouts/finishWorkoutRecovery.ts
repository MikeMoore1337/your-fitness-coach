import type { QueryClient } from '@tanstack/react-query';
import type { Workout } from '../../shared/api/types';

export async function reconcileFinishedWorkout(
  queryClient: QueryClient,
  completedWorkout: Workout,
  clearLocalState: () => Promise<void>,
): Promise<void> {
  await clearLocalState();
  await queryClient.cancelQueries({ queryKey: ['workout', 'today'], exact: true });
  await queryClient.invalidateQueries({ queryKey: ['workout'], refetchType: 'none' });
  await queryClient.invalidateQueries({ queryKey: ['weekly-check-ins'], refetchType: 'none' });
  queryClient.setQueryData(['workout', 'today'], completedWorkout);
  window.setTimeout(() => {
    void queryClient.refetchQueries({ queryKey: ['workout'], type: 'active' });
    void queryClient.refetchQueries({ queryKey: ['weekly-check-ins'], type: 'active' });
  }, 650);
}
