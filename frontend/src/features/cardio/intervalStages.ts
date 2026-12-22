export type IntervalStage = {
  kind: 'warmup' | 'work' | 'rest' | 'cooldown';
  round: number | null;
  seconds: number;
};

export function buildIntervalStages(plan: {
  rounds: number;
  work: number;
  rest: number;
  warmup: number;
  cooldown: number;
  finalRest: boolean;
}): IntervalStage[] {
  const { rounds, work, rest, warmup, cooldown, finalRest } = plan;
  // The existing API allows 100 stages, 3600 seconds each and ten hours total.
  if (
    !Number.isInteger(rounds) ||
    rounds < 1 ||
    rounds > 50 ||
    typeof finalRest !== 'boolean' ||
    ![work, rest, warmup, cooldown].every((n) => Number.isInteger(n) && n >= 0 && n <= 3600) ||
    !work ||
    !rest
  )
    throw new RangeError('Проверьте число кругов и длительность этапов');
  const stages: IntervalStage[] = [];
  if (warmup) stages.push({ kind: 'warmup', round: null, seconds: warmup });
  for (let round = 1; round <= rounds; round++) {
    stages.push({ kind: 'work', round, seconds: work });
    if (round < rounds || finalRest) stages.push({ kind: 'rest', round, seconds: rest });
  }
  if (cooldown) stages.push({ kind: 'cooldown', round: null, seconds: cooldown });
  if (stages.length > 100 || stages.reduce((sum, stage) => sum + stage.seconds, 0) > 36000)
    throw new RangeError('Слишком много этапов или превышено время занятия');
  return stages;
}
