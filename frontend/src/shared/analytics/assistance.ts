import { api } from '../api/client';
export function observeAssistance(
  feature: 'sets' | 'food' | 'program' | 'report' | 'explain',
  event: 'preview' | 'confirmed' | 'corrected' | 'cancelled' | 'error',
) {
  if (
    typeof navigator === 'undefined' ||
    navigator.onLine === false ||
    navigator.doNotTrack === '1'
  )
    return;
  try {
    void Promise.resolve(
      api('/api/v1/assistance/events', { method: 'POST', body: { feature, event } }),
    ).catch(() => undefined);
  } catch {
    return;
  }
}
