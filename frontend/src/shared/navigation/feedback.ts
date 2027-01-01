import { hasNoDuplicateParams, positiveIntegerParam } from './routeParams';

export const feedbackHistory = '/app?section=profile#profile-trainer';
export const notificationCenter = '/app?section=profile#profile-notifications';
const today = '/app?section=today';
export function feedbackLink(id: number, from = today) {
  return (
    '/app?' + new URLSearchParams({ section: 'profile', feedback_id: String(id), return_to: from })
  );
}

export function feedbackRoute(search: string) {
  const params = new URLSearchParams(search);
  if (!params.has('feedback_id') || params.get('section') !== 'profile') return null;
  const from = params.get('return_to');
  const valid =
    hasNoDuplicateParams(params) &&
    Array.from(params.keys()).every((key) => ['section', 'feedback_id', 'return_to'].includes(key));
  const id = valid ? positiveIntegerParam(params, 'feedback_id') : null;
  return {
    id: id && id <= 2147483647 ? id : null,
    back: valid && (from === notificationCenter || from === feedbackHistory) ? from : today,
  };
}
