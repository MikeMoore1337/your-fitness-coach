import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  coachPathForTab,
  coachTabFromSearch,
  demoReturnPathFromLogin,
  focusedContextReturn,
  NavigationProvider,
  useNavigation,
  safeTrainerReturnPath,
  progressReportReturn,
} from '../../../../src/shared/navigation/router';

describe('NavigationProvider Telegram BackButton', () => {
  const callbacks = new Set<() => void>();
  const backButton = {
    show: vi.fn(),
    hide: vi.fn(),
    setText: vi.fn(),
    enable: vi.fn(),
    disable: vi.fn(),
    onClick: vi.fn((callback: () => void) => callbacks.add(callback)),
    offClick: vi.fn((callback: () => void) => callbacks.delete(callback)),
  };

  beforeEach(() => {
    callbacks.clear();
    Object.values(backButton).forEach((mock) => mock.mockClear());
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    window.history.replaceState({}, '', '/app?workout_id=43&comment_id=7&workout_exercise_id=55');
    window.Telegram = { WebApp: { initData: 'signed', BackButton: backButton } };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete window.Telegram;
    window.history.replaceState({}, '', '/');
  });

  it('показывает BackButton во вложенном feedback-контексте и возвращает в Прогресс', async () => {
    render(
      <NavigationProvider>
        <div>content</div>
      </NavigationProvider>,
    );

    expect(backButton.show).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(1);
    act(() => callbacks.values().next().value?.());

    await waitFor(() => expect(window.location.href).toMatch(/\/app\?section=progress$/));
    expect(backButton.hide).toHaveBeenCalled();
  });

  it('скрывает native BackButton на root active workout с видимым in-page back', () => {
    window.history.replaceState({}, '', '/app?section=today');

    render(
      <NavigationProvider>
        <button type="button">К сводке</button>
      </NavigationProvider>,
    );

    expect(screen.getByRole('button', { name: 'К сводке' })).toBeInTheDocument();
    expect(backButton.hide).toHaveBeenCalled();
    expect(backButton.show).not.toHaveBeenCalled();
    expect(callbacks.size).toBe(0);
  });

  it('возвращает из тренировки в точную ревизию программы и отклоняет внешний return_to', async () => {
    const returnTo = '/app?section=programs&program_history=77&program_revision=4';
    window.history.replaceState(
      {},
      '',
      `/app?section=progress&workout_id=943&program_history=77&program_revision=4&return_to=${encodeURIComponent(returnTo)}`,
    );

    render(
      <NavigationProvider>
        <div>content</div>
      </NavigationProvider>,
    );
    act(() => callbacks.values().next().value?.());

    await waitFor(() => expect(window.location.href).toContain(returnTo));
    expect(
      focusedContextReturn(
        `?workout_id=943&program_history=77&program_revision=4&return_to=${encodeURIComponent('https://example.com/steal')}`,
      ),
    ).toBe('/app?section=progress');
    expect(
      focusedContextReturn(
        `?section=programs&workout_id=43&return_to=${encodeURIComponent('/app?section=today')}`,
      ),
    ).toBe('/app?section=today');
    expect(focusedContextReturn('?section=programs&workout_id=43')).toBe('/app?section=programs');
  });

  it('возвращает из detail-state Progress в Overview с выбранным периодом', () => {
    expect(
      focusedContextReturn('?section=progress&progress_period=days_90&progress_view=nutrition'),
    ).toBe('/app?section=progress&progress_period=days_90');
  });

  it('notifies a navigation subscriber before changing location', () => {
    const seen: string[] = [];
    function Subscriber() {
      const { beforeNavigate, navigate } = useNavigation();
      useEffect(
        () =>
          beforeNavigate((destination) => seen.push(`${window.location.search}|${destination}`)),
        [beforeNavigate],
      );
      return <button onClick={() => navigate('/app?section=nutrition')}>Открыть</button>;
    }
    const view = render(
      <NavigationProvider>
        <Subscriber />
      </NavigationProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
    expect(seen).toEqual([
      '?workout_id=43&comment_id=7&workout_exercise_id=55|/app?section=nutrition',
    ]);
    view.unmount();
  });

  it('reconciles a hash change between initial render and event subscription', () => {
    window.history.replaceState({}, '', '/app?section=profile');
    function EarlyHashChange() {
      const { hash } = useNavigation();
      useLayoutEffect(() => {
        window.history.replaceState({}, '', '/app?section=profile#profile-security');
        window.dispatchEvent(new Event('hashchange'));
      }, []);
      return <output data-testid="current-hash">{hash}</output>;
    }

    render(
      <NavigationProvider>
        <EarlyHashChange />
      </NavigationProvider>,
    );

    expect(screen.getByTestId('current-hash')).toHaveTextContent('#profile-security');
  });

  it('сохраняет раздел и период при возврате из личного отчёта без внешнего перехода', () => {
    expect(progressReportReturn('?period=days_90&progress_view=history')).toBe(
      '/app?section=progress&progress_view=history&progress_period=90',
    );
    expect(
      progressReportReturn(
        '?period=custom&date_from=2026-10-01&date_to=2026-10-09&progress_view=body',
      ),
    ).toBe(
      '/app?section=progress&progress_view=body&progress_period=custom&progress_from=2026-10-01&progress_to=2026-10-09',
    );
    expect(
      progressReportReturn(
        '?progress_view=https://evil.example&return_to=https://evil.example&period=custom&date_from=bad&date_to=bad',
      ),
    ).toBe('/app?section=progress');
  });

  it('возвращает из публичного demo на landing без запуска защищённого TMA auth', async () => {
    window.history.replaceState({}, '', '/demo?scenario=trainer');

    render(
      <NavigationProvider>
        <div>demo</div>
      </NavigationProvider>,
    );

    expect(backButton.show).toHaveBeenCalledOnce();
    act(() => callbacks.values().next().value?.());

    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(window.location.pathname).not.toBe('/app');
  });

  it('возвращает из demo auth handoff в allowlisted scenario', async () => {
    window.history.replaceState({}, '', '/login?next=%2Fapp&from=demo&scenario=nutrition');

    render(
      <NavigationProvider>
        <div>login</div>
      </NavigationProvider>,
    );
    act(() => callbacks.values().next().value?.());

    await waitFor(() => expect(window.location.href).toMatch(/\/demo\?scenario=nutrition$/));
    expect(demoReturnPathFromLogin('?from=demo&scenario=trainer&cabinet=1&section=trainer')).toBe(
      '/demo?cabinet=1&scenario=trainer&section=trainer',
    );
    expect(demoReturnPathFromLogin('?from=demo&scenario=nutrition&cabinet=1&section=trainer')).toBe(
      '/demo?cabinet=1&scenario=nutrition&section=today',
    );
    expect(
      demoReturnPathFromLogin('?from=demo&scenario=self_training&cabinet=1&section=plan'),
    ).toBe('/demo?cabinet=1&scenario=self_training&section=plan');
    expect(
      demoReturnPathFromLogin('?from=demo&scenario=self_training&cabinet=1&section=profile'),
    ).toBe('/demo?cabinet=1&scenario=self_training&section=profile');
    expect(demoReturnPathFromLogin('?from=demo&scenario=https://evil.example')).toBeNull();
  });

  it('использует текущие trainer tabs и отклоняет stale return context', () => {
    expect(coachTabFromSearch('')).toBe('today');
    expect(coachTabFromSearch('?tab=clients')).toBe('clients');
    expect(coachTabFromSearch('?tab=tools')).toBe('tools');
    expect(coachTabFromSearch('?tab=unknown')).toBe('today');
    expect(coachTabFromSearch('?client_id=42')).toBe('clients');
    expect(coachTabFromSearch('?client_id=bad')).toBe('today');
    expect(coachTabFromSearch('?client_id=9007199254740992')).toBe('today');
    expect(coachTabFromSearch('?tab=clients&tab=programs')).toBe('today');
    expect(coachPathForTab('programs')).toBe('/coach?tab=programs');
    expect(safeTrainerReturnPath('/coach?tab=clients')).toBe('/coach?tab=clients');
    expect(safeTrainerReturnPath('/coach?tab=unknown')).toBeNull();
    expect(safeTrainerReturnPath('/coach?client_id=42')).toBeNull();
    expect(safeTrainerReturnPath('/coach?tab=clients&tab=programs')).toBeNull();
    expect(safeTrainerReturnPath('https://evil.example/coach?tab=clients')).toBeNull();
  });

  it('отклоняет неоднозначные и небезопасные query-параметры навигации', () => {
    expect(coachTabFromSearch('?client_id=42&client_id=bad')).toBe('today');
    expect(demoReturnPathFromLogin('?from=demo&scenario=nutrition&scenario=trainer')).toBeNull();
    expect(
      progressReportReturn(
        '?handoff_id=9007199254740992&return_to=%2Fapp%3Fsection%3Dprofile%23profile-notifications',
      ),
    ).toBe('/app?section=progress');
    expect(focusedContextReturn('?workout_id=9007199254740992')).toBeNull();
    expect(
      focusedContextReturn(
        `?workout_id=43&return_to=${encodeURIComponent('/app?section=profile&section=profile#profile-notifications')}`,
      ),
    ).toBe('/app?section=progress');
  });
});
