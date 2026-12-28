import { useContext, useState } from 'react';
import type { Workout } from '../../shared/api/types';
import { ActiveWorkoutSyncContext } from './ActiveWorkoutSync';
import { queueContextId } from './activeWorkoutQueue';

type WorkoutSet = Workout['exercises'][number]['sets'][number];

export type CompletedStrengthDraft = {
  reps: string;
  weight: string;
  rir: NonNullable<WorkoutSet['rir']> | null;
  setKind: NonNullable<WorkoutSet['set_kind']>;
  reachedFailure: boolean;
};

export type SideDraft = {
  reps: string;
  weight: string;
  rir: NonNullable<WorkoutSet['rir']> | null;
  failure: boolean | null;
  completed: boolean;
  present: boolean;
};

export type SidesDraft = Record<'left' | 'right', SideDraft>;

export type CompletedCardioDraft = {
  duration: string;
  distance: string;
  averageHeartRate: string;
  heartRateZone: string;
};

type FormDraft =
  | {
      kind: 'strength';
      values: CompletedStrengthDraft;
      original: CompletedStrengthDraft | null;
      showError: boolean;
    }
  | {
      kind: 'sides';
      values: SidesDraft;
      firstSide: 'left' | 'right' | '';
      split: boolean;
      showError: boolean;
    }
  | {
      kind: 'cardio';
      values: CompletedCardioDraft;
      original: CompletedCardioDraft | null;
      validation: string | null;
    };

// Raw input and unsubmitted edits belong to the current workout UI only, never the sync queue.
export type WorkoutFormDrafts = Map<
  number,
  { version: number; completed: boolean; draft: FormDraft }
>;

export function useWorkoutFormDraft(set: WorkoutSet, completed: boolean) {
  const sync = useContext(ActiveWorkoutSyncContext);
  const drafts = sync?.drafts;
  const version = set.version ?? 1;
  const [restored] = useState(() => {
    const saved = drafts?.get(set.id);
    if (!saved || saved.completed !== completed) return null;
    // A previous keystroke or an offline completion can sync while a quick action is open.
    const accepted = sync?.acceptedVersions?.[String(set.id)];
    const ownUpdate = accepted?.origin_id === queueContextId && accepted.version === version;
    if (saved.version !== version && !ownUpdate) return null;
    return saved.draft;
  });
  const remember = (draft: FormDraft | null) => {
    if (draft) drafts?.set(set.id, { version, completed, draft });
    else drafts?.delete(set.id);
  };
  return { restored, remember };
}
