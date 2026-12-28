import { createContext, useContext, useState } from 'react';
import type { Workout } from '../../shared/api/types';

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
  | { kind: 'cardio'; values: CompletedCardioDraft; original: CompletedCardioDraft };

// Raw input and unsubmitted edits belong to the current workout UI only, never the sync queue.
export type WorkoutFormDrafts = Map<
  number,
  { version: number; completed: boolean; draft: FormDraft }
>;
export const WorkoutFormDraftContext = createContext<WorkoutFormDrafts | null>(null);

export function useWorkoutFormDraft(set: WorkoutSet, completed: boolean) {
  const drafts = useContext(WorkoutFormDraftContext);
  const version = set.version ?? 1;
  const [restored] = useState(() => {
    const saved = drafts?.get(set.id);
    if (!saved || saved.completed !== completed || saved.version !== version) return null;
    return saved.draft;
  });
  const remember = (draft: FormDraft | null) => {
    if (draft) drafts?.set(set.id, { version, completed, draft });
    else drafts?.delete(set.id);
  };
  return { restored, remember };
}
