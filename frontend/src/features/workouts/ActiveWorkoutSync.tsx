import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { Workout } from '../../shared/api/types';
import {
  ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT,
  loadCurrentActiveWorkoutSnapshot,
} from './activeWorkoutQueue';
import { useActiveWorkoutQueue } from './useActiveWorkoutQueue';
import { WorkoutFormDraftContext, type WorkoutFormDrafts } from './workoutFormDrafts';

export const ActiveWorkoutSyncContext = createContext<ReturnType<
  typeof useActiveWorkoutQueue
> | null>(null);

export function ActiveWorkoutSyncProvider({
  userId,
  enabled,
  children,
}: {
  userId: number | undefined;
  enabled: boolean;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const workout = useQuery({
    queryKey: ['workout', 'today'],
    queryFn: () => api<Workout>('/api/v1/workouts/today'),
    enabled: false,
    initialData: () => (enabled && userId ? loadCurrentActiveWorkoutSnapshot(userId) : undefined),
    initialDataUpdatedAt: 0,
  });
  const sync = useActiveWorkoutQueue(
    enabled ? userId : undefined,
    enabled ? workout.data : undefined,
  );
  const activeWorkoutId = workout.data?.status === 'in_progress' ? workout.data.id : undefined;
  const drafts = useMemo<WorkoutFormDrafts | null>(
    () => (enabled && userId && activeWorkoutId ? new Map() : null),
    [enabled, userId, activeWorkoutId],
  );
  useEffect(() => {
    if (!enabled || !userId) return;
    const onQueueChanged = (event: Event) => {
      if ((event as CustomEvent<number>).detail !== userId) return;
      if (queryClient.getQueryData(['workout', 'today'])) return;
      const snapshot = loadCurrentActiveWorkoutSnapshot(userId);
      if (snapshot) queryClient.setQueryData(['workout', 'today'], snapshot);
    };
    window.addEventListener(ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT, onQueueChanged);
    return () => window.removeEventListener(ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT, onQueueChanged);
  }, [enabled, queryClient, userId]);
  return (
    <ActiveWorkoutSyncContext.Provider value={enabled ? sync : null}>
      <WorkoutFormDraftContext.Provider value={drafts}>{children}</WorkoutFormDraftContext.Provider>
    </ActiveWorkoutSyncContext.Provider>
  );
}

export function ActiveWorkoutSyncNotice() {
  const sync = useContext(ActiveWorkoutSyncContext);
  if (!sync?.pendingCount) return null;
  return (
    <p className="muted" role="status">
      {sync.message ??
        (sync.durable
          ? 'Изменения тренировки сохранены на устройстве и ожидают синхронизации.'
          : 'Не удалось сохранить изменения на устройстве. Не закрывайте приложение.')}
    </p>
  );
}
