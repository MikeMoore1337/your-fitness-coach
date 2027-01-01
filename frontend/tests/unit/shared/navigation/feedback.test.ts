import { expect, it } from 'vitest';
import {
  feedbackRoute,
  feedbackLink,
  notificationCenter,
  feedbackHistory,
} from '../../../../src/shared/navigation/feedback';
it('restores only known client destinations and rejects ambiguous identities', () => {
  for (const back of [notificationCenter, feedbackHistory, '/app?section=today']) {
    const search = feedbackLink(104, back).slice(4);
    expect(feedbackRoute(search)).toEqual({ id: 104, back });
    expect(feedbackRoute(search + '&feedback_id=1')?.id).toBeNull();
    expect(feedbackRoute(search + '&section=profile')?.id).toBeNull();
  }
  expect(feedbackRoute('?section=profile&feedback_id=09&return_to=https://example.com')?.back).toBe(
    '/app?section=today',
  );
  expect(feedbackRoute('?section=profile&feedback_id=999999999999')?.id).toBeNull();
});
