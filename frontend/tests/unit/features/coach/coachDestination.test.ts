import { describe, expect, it } from 'vitest';
import {
  coachCheckInPath,
  coachDestination,
  operationDestination,
} from '../../../../src/features/coach/coachDestination';

const parse = (query: string) => coachDestination(new URLSearchParams(query));

describe('coach destinations', () => {
  it('requires an unambiguous operation, workspace and recipient', () => {
    const read = (query: string) => operationDestination(new URLSearchParams(query));
    for (const [kind, tool] of [
      ['task', 'tasks'],
      ['session', 'schedule'],
      ['payment', 'finance'],
      ['package', 'finance'],
    ]) {
      const base = `tab=tools&tool=${tool}`;
      const target = base + `&operation=${kind}&operation_id=12&client_id=3`;
      expect(read(base)).toBeNull();
      expect(read(target)).toEqual({ kind, id: 12, clientId: 3 });
      for (const bad of [
        target + '&operation_id=12',
        target + '&client_id=3',
        target + '&check_in_id=2',
        target.replace('12', '0'),
        target.replace('12', '2.3'),
        target.replace('tools', 'today'),
        target.replace('tool=' + tool, 'tool=reviews'),
        base + '&operation=' + kind,
      ])
        expect(read(bad)).toBe('invalid');
    }
  });
  it('distinguishes weeks, workouts, general workspace and legacy links', () => {
    for (const id of [8, 9]) {
      expect(parse(new URL(coachCheckInPath(2, id), 'https://example.test').search)).toEqual({
        clientId: 2,
        section: 'review',
        checkInId: id,
      });
    }
    expect(parse('client_id=2&workout_id=8')).toEqual({
      clientId: 2,
      section: 'workout',
      workoutId: 8,
    });
    expect(parse('client_id=2&focus=weekly_check_in')).toEqual({
      clientId: 2,
      section: 'timeline',
    });
    expect(parse('client_id=2&focus=review_workspace')).toEqual({ clientId: 2, section: 'review' });
    expect(parse('client_id=2&focus=program')).toEqual({ clientId: 2, section: 'program' });
    expect(parse('tab=clients&client_id=2')).toEqual({ clientId: 2, section: 'client' });
    expect(parse('tab=tools&tool=schedule')).toBeNull();
  });

  it.each([
    'client_id=0',
    'client_id=2&client_id=3',
    'check_in_id=5',
    'workout_id=1',
    'client_id=2&workout_id=1&workout_id=2',
    'client_id=2&focus=weekly_check_in&workout_id=1',
    'client_id=2&focus=weekly_check_in&check_in_id=',
    'client_id=2&focus=unknown',
    'client_id=2&focus=program&check_in_id=1',
    'client_id=2&check_in_id=2',
    'client_id=2&focus=weekly_check_in&check_in_id=2&check_in_id=2',
    'client_id=2&focus=review_workspace&focus=program',
    'client_id=2&tab=tools',
    'client_id=2&workout_id=9007199254740992',
    'client_id=2&tool=finance',
  ])('does not silently reinterpret %s', (query) => {
    expect(parse(query)).toBe('invalid');
  });
});
