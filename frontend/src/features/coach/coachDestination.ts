import { hasNoDuplicateParams, positiveIntegerParam } from '../../shared/navigation/routeParams';

export type CoachDestination = {
  clientId: number;
  section: 'client' | 'program' | 'review' | 'timeline' | 'workout';
  checkInId?: number;
  workoutId?: number;
  programId?: number;
};

const targetKeys = ['client_id', 'focus', 'check_in_id', 'workout_id', 'program_id'];

export function coachDestination(params: URLSearchParams): CoachDestination | 'invalid' | null {
  if (!targetKeys.some((key) => params.has(key))) return null;
  const clientId = positiveIntegerParam(params, 'client_id');
  if (
    !clientId ||
    !hasNoDuplicateParams(params, [...targetKeys, 'tab']) ||
    (params.has('tab') && params.get('tab') !== 'clients') ||
    params.has('tool')
  )
    return 'invalid';

  const focus = params.get('focus');
  const checkInId = positiveIntegerParam(params, 'check_in_id');
  const workoutId = positiveIntegerParam(params, 'workout_id');
  const programId = positiveIntegerParam(params, 'program_id');
  if (params.has('workout_id')) {
    return workoutId && focus === null && !params.has('check_in_id') && !params.has('program_id')
      ? { clientId, section: 'workout', workoutId }
      : 'invalid';
  }
  if (params.has('check_in_id')) {
    return checkInId &&
      (focus === 'weekly_check_in' || focus === 'review_workspace') &&
      !params.has('program_id')
      ? { clientId, section: 'review', checkInId }
      : 'invalid';
  }
  if (params.has('program_id')) {
    return programId && focus === 'program'
      ? { clientId, section: 'program', programId }
      : 'invalid';
  }
  switch (focus) {
    case 'weekly_check_in':
      // Older inbox URLs identify a client but never a particular report.
      return { clientId, section: 'timeline' };
    case 'review_workspace':
      return { clientId, section: 'review' };
    case 'program':
      return { clientId, section: 'program' };
    case null:
      return { clientId, section: 'client' };
    default:
      return 'invalid';
  }
}

export function coachCheckInPath(clientId: number, checkInId: number) {
  return `/coach?client_id=${clientId}&focus=weekly_check_in&check_in_id=${checkInId}`;
}
