import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProgramPreferences } from '../../../../src/features/programs/ProgramPreferences';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
import { api } from '../../../../src/shared/api/client';
import type { User } from '../../../../src/shared/api/types';

vi.mock('../../../../src/shared/api/client', () => ({ api: vi.fn() }));

const partial = {
  id: 8,
  profile: { timezone: 'Europe/Moscow', goal: 'muscle_gain', workouts_per_week: 3, level: null },
} as User;
const saved = { ...partial, profile: { ...partial.profile!, level: 'beginner' } } as User;
function mount(latest: User = partial) {
  const onDone = vi.fn();
  const reloadUser = vi.fn().mockResolvedValueOnce(latest).mockResolvedValueOnce(saved);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NavigationProvider>
        <ProgramPreferences
          user={partial}
          reloadUser={reloadUser}
          onDone={onDone}
          onCancel={vi.fn()}
        />
      </NavigationProvider>
    </QueryClientProvider>,
  );
  return { onDone, reloadUser };
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '');
});

it('asks for the missing level only, restores the unsaved selection and verifies a single partial update', async () => {
  mount();
  expect(screen.getByRole('heading', { name: 'Уровень' })).toBe(document.activeElement);
  fireEvent.click(screen.getByRole('button', { name: /^Начальный/ }));
  expect(api).not.toHaveBeenCalled();
  cleanup();
  const { onDone, reloadUser } = mount();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить и подобрать' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  expect(reloadUser).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenCalledExactlyOnceWith('/api/v1/me/profile', {
    method: 'PATCH',
    body: { level: 'beginner' },
  });
  expect(window.history.state.programAnswers).toBeUndefined();
});

it('does not overwrite a newly confirmed value or reuse another athlete’s unfinished answers', async () => {
  window.history.replaceState(
    { programAnswers: { userId: 7, answers: { level: 'advanced' } } },
    '',
  );
  const { onDone } = mount({ ...saved, profile: { ...saved.profile!, level: 'intermediate' } });
  fireEvent.click(screen.getByRole('button', { name: /^Начальный/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить и подобрать' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Профиль изменился');
  expect(api).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});
