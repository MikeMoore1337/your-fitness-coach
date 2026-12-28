import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PwaProvider, usePwa } from '../../../src/shared/pwa/PwaProvider';
import { PWA_INSTALL_STATE_KEY, PWA_SAFE_UPDATE_EVENT } from '../../../src/shared/pwa/pwaRuntime';

function Probe() {
  const pwa = usePwa();
  return (
    <>
      <output data-testid="install-visible">{String(pwa.shouldShowInstallPrompt)}</output>
      <output data-testid="update-available">{String(pwa.updateAvailable)}</output>
      <output data-testid="update-blocked">{String(pwa.updateBlockedByWorkout)}</output>
    </>
  );
}

const originalNavigatorProperties = new Map<PropertyKey, PropertyDescriptor | undefined>();

function overrideNavigatorProperty(property: PropertyKey, value: unknown): void {
  if (!originalNavigatorProperties.has(property)) {
    originalNavigatorProperties.set(property, Object.getOwnPropertyDescriptor(navigator, property));
  }
  Object.defineProperty(navigator, property, { configurable: true, value });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  delete window.Telegram;
  for (const [property, descriptor] of originalNavigatorProperties) {
    if (descriptor) Object.defineProperty(navigator, property, descriptor);
    else delete (navigator as unknown as Record<PropertyKey, unknown>)[property];
  }
  originalNavigatorProperties.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('PwaProvider', () => {
  it('captures the browser install option but does not expose it before product value', async () => {
    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );

    const prompt = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    };
    const event = new Event('beforeinstallprompt');
    Object.defineProperty(event, 'prompt', { value: prompt.prompt });
    Object.defineProperty(event, 'userChoice', { value: prompt.userChoice });
    window.dispatchEvent(event);

    await waitFor(() => expect(screen.getByTestId('install-visible')).toHaveTextContent('false'));

    localStorage.setItem(
      PWA_INSTALL_STATE_KEY,
      JSON.stringify({ appOpenCount: 2, qualified: true, dismissedUntil: 0 }),
    );
    cleanup();
    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('install-visible')).toHaveTextContent('false'));
    window.dispatchEvent(event);
    await waitFor(() => expect(screen.getByTestId('install-visible')).toHaveTextContent('true'));
  });

  it('does not offer Safari install instructions inside an iOS Telegram Mini App', async () => {
    localStorage.setItem(
      PWA_INSTALL_STATE_KEY,
      JSON.stringify({ appOpenCount: 2, qualified: true, dismissedUntil: 0 }),
    );
    overrideNavigatorProperty('userAgent', 'Mozilla/5.0 (iPhone)');
    overrideNavigatorProperty('platform', 'iPhone');
    overrideNavigatorProperty('maxTouchPoints', 0);
    window.Telegram = { WebApp: { initData: 'signed-init-data' } };

    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );

    expect(screen.getByTestId('install-visible')).toHaveTextContent('false');
    expect(screen.queryByText('Быстрый возврат к тренировке')).not.toBeInTheDocument();
  });

  it('does not treat the first installed controller as a waiting update', async () => {
    const worker = Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
    const registration = {
      waiting: null as typeof worker | null,
      installing: worker as typeof worker | null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const serviceWorker = {
      controller: null as typeof worker | null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      register: vi.fn().mockResolvedValue(registration),
    };
    overrideNavigatorProperty('serviceWorker', serviceWorker);
    const key = 'fit_active_workout_queue_v4_user_7_workout_42';
    const pending = JSON.stringify({ workout_snapshot: { status: 'in_progress' }, queue: [] });
    localStorage.setItem(key, pending);

    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );
    await waitFor(() =>
      expect(registration.addEventListener).toHaveBeenCalledWith(
        'updatefound',
        expect.any(Function),
      ),
    );
    const onUpdateFound = registration.addEventListener.mock.calls.find(
      ([type]) => type === 'updatefound',
    )?.[1] as () => void;
    expect(onUpdateFound).toBeTypeOf('function');
    onUpdateFound();
    serviceWorker.controller = worker;
    registration.waiting = worker;
    registration.installing = null;
    worker.state = 'installed';
    act(() => worker.dispatchEvent(new Event('statechange')));

    expect(screen.getByTestId('update-available')).toHaveTextContent('false');
    expect(screen.getByTestId('update-blocked')).toHaveTextContent('false');
    expect(screen.queryByText('Доступно обновление')).not.toBeInTheDocument();
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(pending);
  });

  it('dismisses only the current notice and still offers the next update', async () => {
    const waiting = { postMessage: vi.fn() };
    const installing = Object.assign(new EventTarget(), {
      state: 'installing',
      postMessage: vi.fn(),
    });
    const registration = Object.assign(new EventTarget(), {
      waiting,
      installing,
      update: vi.fn().mockResolvedValue(undefined),
    });
    overrideNavigatorProperty('serviceWorker', {
      controller: {},
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      register: vi.fn().mockResolvedValue(registration),
    });

    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Закрыть уведомление об обновлении' }),
    );
    expect(screen.queryByText('Доступно обновление')).not.toBeInTheDocument();
    expect(screen.getByTestId('update-available')).toHaveTextContent('true');
    expect(waiting.postMessage).not.toHaveBeenCalled();

    registration.dispatchEvent(new Event('updatefound'));
    installing.state = 'installed';
    act(() => installing.dispatchEvent(new Event('statechange')));
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    expect(installing.postMessage).toHaveBeenCalledWith({ type: 'YFC_PWA_SKIP_WAITING' });
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('keeps the delayed update after dismissal until the workout is safe to update', async () => {
    const postMessage = vi.fn();
    const waiting = { postMessage };
    const registration = {
      waiting,
      installing: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    overrideNavigatorProperty('serviceWorker', {
      controller: {},
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      register: vi.fn().mockResolvedValue(registration),
    });
    const key = 'fit_active_workout_queue_v4_user_7_workout_42';
    const pending = JSON.stringify({ workout_snapshot: { status: 'in_progress' }, queue: [] });
    localStorage.setItem(key, pending);

    render(
      <PwaProvider>
        <Probe />
      </PwaProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('update-blocked')).toHaveTextContent('true');
      expect(screen.getByRole('button', { name: 'После тренировки' })).toBeDisabled();
    });
    expect(postMessage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть уведомление об обновлении' }));
    expect(screen.queryByText('Доступно обновление')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'После тренировки' })).not.toBeInTheDocument();
    expect(screen.getByTestId('update-blocked')).toHaveTextContent('true');
    expect(localStorage.getItem(key)).toBe(pending);
    act(() => window.dispatchEvent(new Event(PWA_SAFE_UPDATE_EVENT)));
    expect(postMessage).not.toHaveBeenCalled();

    localStorage.removeItem(key);
    act(() => window.dispatchEvent(new Event(PWA_SAFE_UPDATE_EVENT)));
    await waitFor(() => expect(postMessage).toHaveBeenCalledWith({ type: 'YFC_PWA_SKIP_WAITING' }));
  });
});
