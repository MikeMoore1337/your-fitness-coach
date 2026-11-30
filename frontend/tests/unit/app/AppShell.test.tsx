import { useContext } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QuickAddPlacementContext } from '../../../src/app/QuickAddPlacementContext';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell, TRAINER_DESTINATIONS, type DemoAppShellConfig } from '../../../src/app/AppShell';
import { PRODUCT_EVENT_NAME } from '../../../src/shared/analytics/productEvents';

const logout = vi.fn();
function stubViewport(initialWidth: number, reducedMotion = false) {
  let width = initialWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => width });
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      if (query === '(max-width: 899px)') return width < 900;
      if (query === '(prefers-reduced-motion: reduce)') return reducedMotion;
      return false;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  return (nextWidth: number) => {
    width = nextWidth;
    window.dispatchEvent(new Event('resize'));
  };
}

function finishAnimation(element: Element, animationName: string) {
  const event = new Event('animationend', { bubbles: true });
  Object.defineProperty(event, 'animationName', { value: animationName });
  fireEvent(element, event);
}
const { authState, avatarFile, navigation, pwa, user } = vi.hoisted(() => ({
  authState: { missing: false },
  avatarFile: vi.fn(),
  navigation: { path: '/coach', search: '' },
  pwa: {
    enabled: true,
    isStandalone: false,
    isIosInstallSurface: false,
    shouldShowInstallPrompt: false,
    installPromptAvailable: false,
    installPending: false,
    recordAppValue: vi.fn(),
    markInstallOptionShown: vi.fn(),
    install: vi.fn(async () => undefined),
    dismissInstall: vi.fn(),
    updateAvailable: false,
    updateBlockedByWorkout: false,
    applyUpdate: vi.fn(),
  },
  user: {
    id: 1,
    username: 'mikhail',
    first_name: 'Михаил',
    is_coach: true,
    is_root: false,
    photo_url: null as string | null,
    custom_avatar: null as null | {
      content_type: 'image/webp';
      byte_size: number;
      width: 512;
      height: 512;
      updated_at: string;
    },
  },
}));

vi.mock('../../../src/shared/api/client', () => ({ apiFile: avatarFile }));

vi.mock('../../../src/app/AuthProvider', () => ({
  useOptionalAuth: () => (authState.missing ? null : { user, logout }),
}));

vi.mock('../../../src/shared/pwa/PwaProvider', () => ({
  usePwa: () => pwa,
}));

vi.mock('../../../src/shared/navigation/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/shared/navigation/router')>()),
  useNavigation: () => navigation,
  AppLink: ({ to, className, children, ...props }: React.ComponentProps<'a'> & { to: string }) => (
    <a href={to} className={className} {...props}>
      {children}
    </a>
  ),
}));

describe('AppShell', () => {
  beforeEach(() => {
    cleanup();
    authState.missing = false;
    user.photo_url = null;
    user.custom_avatar = null;
    user.is_root = false;
    navigation.path = '/coach';
    navigation.search = '';
    logout.mockClear();
    avatarFile.mockReset();
    vi.unstubAllGlobals();
    stubViewport(1280);
    delete window.Telegram;
  });

  it('restores demo trainer focus after a rerender cancels the pending frame', () => {
    const resize = stubViewport(390);
    let frameId = 0;
    const frames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    const demo: DemoAppShellConfig = {
      activeSection: 'trainer',
      brandTo: '/demo',
      destinations: [],
      displayName: 'Демо',
      exitTo: '/',
      moreLinks: [],
      onReset: () => {},
      trainerNavigation: { activeTab: 'clients', destinations: TRAINER_DESTINATIONS },
    };
    const content = (
      <>
        <div className="coach-os-desktop-nav">
          <button role="tab">Сегодня</button>
          <button role="tab">Клиенты</button>
          <button role="tab">Программы</button>
          <button role="tab">Ещё</button>
        </div>
        <button>Другое действие</button>
      </>
    );
    const view = render(<AppShell demo={demo}>{content}</AppShell>);
    frames.clear();
    within(document.querySelector('#appBottomNav') as HTMLElement)
      .getByRole('link', { name: 'Клиенты' })
      .focus();
    act(() => resize(1280));
    view.rerender(
      <AppShell demo={{ ...demo, trainerNavigation: { ...demo.trainerNavigation! } }}>
        {content}
      </AppShell>,
    );
    act(() => {
      for (const callback of [...frames.values()]) callback(0);
    });
    expect(screen.getByRole('tab', { name: 'Клиенты' })).toHaveFocus();

    act(() => resize(390));
    frames.clear();
    within(document.querySelector('#appBottomNav') as HTMLElement)
      .getByRole('link', { name: 'Клиенты' })
      .focus();
    act(() => resize(1280));
    const other = screen.getByRole('button', { name: 'Другое действие' });
    other.focus();
    act(() => {
      for (const callback of [...frames.values()]) callback(0);
    });
    expect(other).toHaveFocus();
  });

  it('показывает основные направления и отделяет рабочее пространство тренера', () => {
    render(<AppShell>Содержимое</AppShell>);

    expect(document.querySelector('.app-desktop-header__workspace')).toHaveTextContent(
      'Рабочее пространствоКлиенты',
    );
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Сегодня' })).toHaveAttribute(
      'href',
      '/app?section=today&trainer_return=%2Fcoach',
    );
    expect(
      Array.from(document.querySelectorAll('.app-bottom-nav__primary > a')).map(
        (link) => link.textContent,
      ),
    ).toEqual(['Сегодня', 'План', 'Питание', 'Прогресс']);
    expect(screen.queryByRole('button', { name: 'Ещё' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Тренер' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('link', { name: 'Админ-панель' })).not.toBeInTheDocument();
    expect(screen.getByText('Ресурсы')).toBeInTheDocument();
    expect(screen.getByText('Михаил')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Быстро добавить' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Выйти из аккаунта' }));
    expect(logout).toHaveBeenCalledOnce();
  });

  it('показывает персональный dock и отдельный быстрый switch для trainer-capable аккаунта', () => {
    navigation.path = '/app';
    render(<AppShell section="today">Содержимое</AppShell>);

    expect(document.querySelector('.app-desktop-header__workspace')).toHaveTextContent(
      'Рабочее пространствоДля себя',
    );
    expect(
      within(document.querySelector('.app-desktop-header') as HTMLElement).getByRole('button', {
        name: 'Быстро добавить',
      }),
    ).toBeInTheDocument();
    expect(
      Array.from(document.querySelectorAll('.app-bottom-nav__primary > a')).map(
        (link) => link.textContent,
      ),
    ).toEqual(['Сегодня', 'План', 'Питание', 'Прогресс']);
    expect(screen.getByRole('link', { name: 'Для себя' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'В кабинет тренера' })).toHaveAttribute(
      'href',
      '/coach',
    );
  });

  it('сохраняет безопасный trainer tab при переходе по персональным разделам', () => {
    navigation.path = '/app';
    navigation.search = '?section=nutrition&trainer_return=%2Fcoach%3Ftab%3Dprograms';
    render(<AppShell section="nutrition">Содержимое</AppShell>);

    expect(screen.getByRole('link', { name: 'В кабинет тренера' })).toHaveAttribute(
      'href',
      '/coach?tab=programs',
    );
    expect(screen.getByRole('link', { name: 'Питание' })).toHaveAttribute(
      'href',
      '/app?section=nutrition&trainer_return=%2Fcoach%3Ftab%3Dprograms',
    );
  });

  it('сохраняет active state для каждого прямого core route', () => {
    navigation.path = '/app';
    for (const [section, label] of [
      ['today', 'Сегодня'],
      ['programs', 'План'],
      ['nutrition', 'Питание'],
      ['progress', 'Прогресс'],
    ] as const) {
      const view = render(<AppShell section={section}>Содержимое</AppShell>);
      expect(screen.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page');
      view.unmount();
    }
  });

  it('records section navigation without putting routes or private data in the event', () => {
    navigation.path = '/app';
    const events: unknown[] = [];
    const listener = (event: Event) => events.push((event as CustomEvent).detail);
    window.addEventListener(PRODUCT_EVENT_NAME, listener);

    render(<AppShell section="today">Содержимое</AppShell>);
    fireEvent.click(screen.getByRole('link', { name: 'Прогресс' }));

    expect(events).toContainEqual(
      expect.objectContaining({
        name: 'section_navigation_selected',
        from_section: 'today',
        to_section: 'progress',
      }),
    );
    expect(JSON.stringify(events)).not.toContain('/app');
    window.removeEventListener(PRODUCT_EVENT_NAME, listener);
  });

  it('открывает единую панель быстрых действий и закрывает её Escape', () => {
    navigation.path = '/app';
    render(<AppShell section="today">Содержимое</AppShell>);

    fireEvent.click(screen.getByRole('button', { name: 'Быстро добавить' }));

    const dialog = screen.getByRole('dialog', { name: 'Что добавить?' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Еда' })).toHaveAttribute(
      'href',
      '/app?section=nutrition&quick_add=food',
    );
    expect(within(dialog).getByRole('link', { name: 'Еда' })).toHaveAccessibleDescription(
      'Быстрый ввод в дневник питания',
    );
    expect(
      within(dialog)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual(['Еда', 'Вода', 'Кардио', 'Замер', 'Самочувствие']);
    expect(document.getElementById('appContent')?.inert).toBe(true);
    expect(
      within(dialog).queryByRole('link', { name: /Открыть AI Coach/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('link', { name: 'Еда' }));
    expect(screen.queryByRole('dialog', { name: 'Что добавить?' })).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Что добавить?' })).not.toBeInTheDocument();
  });

  it('places the existing quick-add action in the progress slot and returns focus after closing', async () => {
    stubViewport(1280);
    navigation.path = '/app';
    function ProgressSlot() {
      const setTarget = useContext(QuickAddPlacementContext);
      return <div data-testid="progress-quick-add-slot" ref={setTarget ?? undefined} />;
    }
    render(
      <AppShell section="progress">
        <ProgressSlot />
      </AppShell>,
    );
    const slot = screen.getByTestId('progress-quick-add-slot');
    const add = within(slot).getByRole('button', { name: 'Быстро добавить' });
    expect(screen.getAllByRole('button', { name: 'Быстро добавить' })).toHaveLength(1);
    fireEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Что добавить?' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(add).toHaveFocus());
  });

  it('keeps a focused quick-add trigger when the progress slot appears after loading', async () => {
    stubViewport(1280);
    navigation.path = '/app';
    function ProgressSlot() {
      const setTarget = useContext(QuickAddPlacementContext);
      return <div data-testid="progress-quick-add-slot" ref={setTarget ?? undefined} />;
    }
    const view = render(<AppShell section="progress">Загрузка</AppShell>);
    const add = screen.getByRole('button', { name: 'Быстро добавить' });
    add.focus();
    view.rerender(
      <AppShell section="progress">
        <ProgressSlot />
      </AppShell>,
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('progress-quick-add-slot')).getByRole('button', {
          name: 'Быстро добавить',
        }),
      ).toBe(add),
    );
    expect(add).toHaveFocus();
  });

  it('keeps focus when a loaded progress slot is removed', async () => {
    stubViewport(1280);
    navigation.path = '/app';
    function ProgressSlot() {
      const setTarget = useContext(QuickAddPlacementContext);
      return <div data-testid="progress-quick-add-slot" ref={setTarget ?? undefined} />;
    }
    const view = render(
      <AppShell section="progress">
        <ProgressSlot />
      </AppShell>,
    );
    const add = within(screen.getByTestId('progress-quick-add-slot')).getByRole('button', {
      name: 'Быстро добавить',
    });
    add.focus();
    view.rerender(<AppShell section="progress">Загрузка</AppShell>);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Быстро добавить' })).toBe(add));
    expect(add).toHaveFocus();
  });

  it('returns focus when the progress slot appears while quick add is open', async () => {
    stubViewport(1280);
    navigation.path = '/app';
    function ProgressSlot() {
      const setTarget = useContext(QuickAddPlacementContext);
      return <div data-testid="progress-quick-add-slot" ref={setTarget ?? undefined} />;
    }
    const view = render(<AppShell section="progress">Загрузка</AppShell>);
    const add = screen.getByRole('button', { name: 'Быстро добавить' });
    fireEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Что добавить?' })).toBeInTheDocument();
    view.rerender(
      <AppShell section="progress">
        <ProgressSlot />
      </AppShell>,
    );
    expect(document.querySelector('[data-testid="quick-add-trigger"]')).toBe(add);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(add).toHaveFocus());
  });

  it('keeps quick add in the mobile dock on resize and restores the floating trigger outside progress', async () => {
    const resize = stubViewport(1280);
    navigation.path = '/app';
    function ProgressSlot() {
      const setTarget = useContext(QuickAddPlacementContext);
      return <div data-testid="progress-quick-add-slot" ref={setTarget ?? undefined} />;
    }
    const view = render(
      <AppShell section="progress">
        <ProgressSlot />
      </AppShell>,
    );
    expect(
      within(screen.getByTestId('progress-quick-add-slot')).getByRole('button', {
        name: 'Быстро добавить',
      }),
    ).toBeInTheDocument();
    resize(390);
    await waitFor(() =>
      expect(
        within(document.querySelector('#appBottomNav') as HTMLElement).getByRole('button', {
          name: 'Быстро добавить',
        }),
      ).toBeInTheDocument(),
    );
    expect(
      within(screen.getByTestId('progress-quick-add-slot')).queryByRole('button', {
        name: 'Быстро добавить',
      }),
    ).not.toBeInTheDocument();
    resize(1280);
    await waitFor(() =>
      expect(
        within(screen.getByTestId('progress-quick-add-slot')).getByRole('button', {
          name: 'Быстро добавить',
        }),
      ).toBeInTheDocument(),
    );
    view.rerender(<AppShell section="today">Сегодня</AppShell>);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Быстро добавить' })).toHaveClass(
        'app-quick-add-trigger--floating',
      ),
    );
    expect(screen.getAllByRole('button', { name: 'Быстро добавить' })).toHaveLength(1);
  });

  it('размещает добавление рядом с четырьмя вкладками dock и возвращает на него фокус', () => {
    stubViewport(390);
    navigation.path = '/app';
    render(<AppShell section="today">Содержимое</AppShell>);

    const primary = document.querySelector('.app-bottom-nav__primary')!;
    expect(Array.from(primary.children).map((item) => item.textContent)).toEqual([
      'Сегодня',
      'План',
      'Питание',
      'Прогресс',
    ]);
    const dock = screen.getByRole('navigation', { name: 'Основная навигация' });
    const add = within(dock).getByRole('button', { name: 'Быстро добавить' });
    expect(add.parentElement).toBe(primary.parentElement);
    expect(add.querySelector('svg[data-icon="plus"]')).toBeInTheDocument();
    expect(add).not.toHaveAttribute('aria-current');
    expect(add).not.toHaveClass('is-active');
    expect(document.querySelector('.app-quick-add-trigger--floating')).toBeNull();

    fireEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Что добавить?' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Что добавить?' })).not.toBeInTheDocument();
    expect(add).toHaveFocus();
  });

  it('keeps the demo quick add in the same navigation group and its scenario menu available', () => {
    stubViewport(390);
    authState.missing = true;
    render(
      <AppShell
        demo={{
          activeSection: 'today',
          brandTo: '/demo?cabinet=1',
          destinations: [{ key: 'today', label: 'Сегодня', icon: 'today', to: '/demo?cabinet=1' }],
          displayName: 'Демо',
          exitTo: '/',
          moreLinks: [],
          onReset: vi.fn(),
        }}
      >
        Демо-содержимое
      </AppShell>,
    );
    const navigation = screen.getByRole('navigation', { name: 'Основная навигация' });
    const add = within(navigation).getByRole('button', { name: 'Быстро добавить' });
    expect(add.parentElement).toBe(
      navigation.querySelector('.app-bottom-nav__primary')?.parentElement,
    );
    expect(document.querySelector('.app-quick-add-trigger--floating')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сценарии' }));
    expect(screen.getByRole('dialog', { name: 'Демо' })).toBeInTheDocument();
  });

  it('keeps quick add available in the personal dock on the mobile admin route', () => {
    stubViewport(390);
    navigation.path = '/admin';
    user.is_root = true;
    render(<AppShell>Администрирование</AppShell>);
    const dock = screen.getByRole('navigation', { name: 'Основная навигация' });
    const add = within(dock).getByRole('button', { name: 'Быстро добавить' });
    expect(add.parentElement).toBe(dock.querySelector('.app-bottom-nav__primary')?.parentElement);
    fireEvent.click(add);
    expect(screen.getByRole('dialog', { name: 'Что добавить?' })).toBeInTheDocument();
  });

  it('does not restore dock height after unmount when fonts finish loading', async () => {
    stubViewport(390);
    navigation.path = '/app';
    const original = Object.getOwnPropertyDescriptor(document, 'fonts');
    let resolveFonts!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready, addEventListener: vi.fn(), removeEventListener: vi.fn() },
    });
    try {
      const view = render(<AppShell section="today">Содержимое</AppShell>);
      expect(document.documentElement.style.getPropertyValue('--app-bottom-nav-height')).not.toBe(
        '',
      );
      view.unmount();
      await act(async () => resolveFonts());
      expect(document.documentElement.style.getPropertyValue('--app-bottom-nav-height')).toBe('');
    } finally {
      if (original) Object.defineProperty(document, 'fonts', original);
      else Reflect.deleteProperty(document, 'fonts');
    }
  });

  it('открывает доступное mobile-меню с secondary navigation и завершает exit после возврата фокуса', async () => {
    stubViewport(390);
    navigation.path = '/app';
    render(<AppShell section="profile">Содержимое</AppShell>);

    const more = screen.getByRole('button', { name: 'Открыть профиль и настройки' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more);

    expect(more).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog', { name: 'Профиль и настройки' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Профиль и настройки' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(dialog).queryByRole('link', { name: 'База знаний' })).not.toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(more).toHaveFocus();
    const closingLayer = document.querySelector<HTMLElement>(
      '.app-more-layer[data-motion-phase="closing"]',
    );
    expect(closingLayer).toBeInTheDocument();
    finishAnimation(closingLayer!, 'app-more-backdrop-out');
    await waitFor(() => expect(document.querySelector('.app-more-layer')).not.toBeInTheDocument());
  });

  it('показывает admin entry только аккаунту с соответствующей capability', () => {
    user.is_root = true;
    user.is_coach = true;
    navigation.path = '/admin';
    render(<AppShell>Содержимое</AppShell>);

    expect(screen.getByRole('link', { name: 'Админ-панель' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('link', { name: 'Тренер' })).toHaveAttribute('href', '/coach');
    expect(user.is_root).toBe(true);
    expect(user.is_coach).toBe(true);
  });

  it('открывает и закрывает mobile-меню сразу при reduced motion', () => {
    stubViewport(390, true);
    navigation.path = '/app';
    render(<AppShell section="today">Содержимое</AppShell>);

    const more = screen.getByRole('button', { name: 'Открыть профиль и настройки' });
    fireEvent.click(more);
    const dialog = screen.getByRole('dialog', { name: 'Профиль и настройки' });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('.app-more-layer')).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it('сохраняет обязательный AuthProvider для обычного production shell', () => {
    authState.missing = true;

    expect(() => render(<AppShell>Содержимое</AppShell>)).toThrow(
      'AppShell must be used inside AuthProvider unless demo config is provided',
    );
  });

  it('использует короткое описание отдельной demo-сессии в rail и mobile menu', () => {
    authState.missing = true;
    render(
      <AppShell
        demo={{
          activeSection: 'today',
          brandTo: '/demo?cabinet=1',
          destinations: [{ key: 'today', label: 'Сегодня', icon: 'today', to: '/demo?cabinet=1' }],
          displayName: 'Демо-кабинет',
          exitTo: '/demo',
          moreLinks: [],
          onReset: vi.fn(),
        }}
      >
        Демо-содержимое
      </AppShell>,
    );

    expect(screen.getByText('Отдельная сессия')).toBeInTheDocument();
    expect(screen.queryByText('Изолированная сессия')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Сценарии' }));
    const dialog = screen.getByRole('dialog', { name: 'Демо-кабинет' });
    expect(within(dialog).getByText('Отдельная сессия')).toBeInTheDocument();
  });

  it('keeps Coach OS reflow separate from the personal quick-add dock and Demo', () => {
    stubViewport(390);
    const coach = render(<AppShell>Кабинет тренера</AppShell>);
    const coachNav = screen.getByRole('navigation', { name: 'Основная навигация' });
    expect(coachNav).toHaveAttribute('data-workspace', 'coach');
    expect(coachNav).toHaveAttribute('data-dock-columns');
    expect(
      within(coachNav).queryByRole('button', { name: 'Быстро добавить' }),
    ).not.toBeInTheDocument();
    coach.unmount();
    authState.missing = true;
    render(
      <AppShell
        demo={{
          activeSection: 'today',
          brandTo: '/demo?cabinet=1',
          destinations: [{ key: 'today', label: 'Сегодня', icon: 'today', to: '/demo?cabinet=1' }],
          displayName: 'Демо',
          exitTo: '/demo',
          moreLinks: [],
          onReset: vi.fn(),
        }}
      >
        Демо
      </AppShell>,
    );
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).not.toHaveAttribute(
      'data-dock-columns',
    );
    expect(screen.getByRole('navigation', { name: 'Основная навигация' })).not.toHaveAttribute(
      'data-workspace',
    );
  });

  it('оставляет в минимальном demo utility только тему и полный выход из демо', () => {
    authState.missing = true;
    render(
      <AppShell
        demo={{
          activeSection: 'today',
          brandTo: '/demo?cabinet=1',
          destinations: [{ key: 'today', label: 'Сегодня', icon: 'today', to: '/demo?cabinet=1' }],
          displayName: 'Демо',
          exitTo: '/',
          menuTitle: 'Сценарии демо',
          minimalUtility: true,
          moreLinks: [{ label: 'Тренировка', to: '/demo?scenario=self_training' }],
          onReset: vi.fn(),
        }}
      >
        Демо-содержимое
      </AppShell>,
    );

    expect(screen.queryByText('Отдельная сессия')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Your Fitness Coach — демо')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Выйти из демо' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Сценарии' }));
    const dialog = screen.getByRole('dialog', { name: 'Сценарии демо' });
    expect(within(dialog).getByText('Выберите следующий сценарий')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Тренировка' })).toBeInTheDocument();
  });

  it('не показывает библиотеку знаний в Web или Telegram Mini App navigation', () => {
    stubViewport(390);
    navigation.path = '/app';
    const web = render(<AppShell section="today">Содержимое</AppShell>);

    expect(screen.queryByRole('link', { name: 'База знаний' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть профиль и настройки' }));
    expect(
      within(screen.getByRole('dialog')).queryByRole('link', { name: 'База знаний' }),
    ).not.toBeInTheDocument();

    web.unmount();
    window.Telegram = { WebApp: { initData: 'signed-init-data' } };
    render(<AppShell section="today">Содержимое</AppShell>);
    expect(screen.queryByRole('link', { name: 'База знаний' })).not.toBeInTheDocument();
  });

  it('показывает тематическую заглушку, если аватар отсутствует или не загрузился', () => {
    const { container, rerender } = render(<AppShell>Содержимое</AppShell>);
    const avatar = container.querySelector('.app-desktop-account-entry__avatar');

    expect(avatar).toHaveTextContent(/🏋️|💪|🏃|🚴|🥗|⚡|🎯|🔥/);

    user.photo_url = 'https://t.me/i/userpic/broken.jpg';
    rerender(<AppShell>Содержимое</AppShell>);
    const image = avatar?.querySelector('img');
    expect(image).toHaveAttribute('src', user.photo_url);

    fireEvent.error(image!);
    expect(avatar?.querySelector('img')).not.toBeInTheDocument();
    expect(avatar).toHaveTextContent(/🏋️|💪|🏃|🚴|🥗|⚡|🎯|🔥/);
  });

  it('показывает private avatar раньше provider photo и возвращается к provider при ошибке', async () => {
    avatarFile.mockResolvedValue({
      blob: new Blob(['private-avatar'], { type: 'image/webp' }),
      filename: null,
    });
    user.custom_avatar = {
      content_type: 'image/webp',
      byte_size: 4096,
      width: 512,
      height: 512,
      updated_at: '2030-01-02T12:00:00',
    };
    user.photo_url = 'https://provider.example.test/avatar.jpg';
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => `blob:${window.location.origin}/private-avatar`);
        static revokeObjectURL = vi.fn();
      },
    );

    const { container } = render(<AppShell>Содержимое</AppShell>);
    const avatar = container.querySelector('.app-desktop-account-entry__avatar');
    await waitFor(() =>
      expect(avatar?.querySelector('img')).toHaveAttribute(
        'src',
        `blob:${window.location.origin}/private-avatar`,
      ),
    );
    const privateImage = avatar?.querySelector('img');
    expect(privateImage).not.toBeNull();
    fireEvent.error(privateImage!);
    expect(avatar?.querySelector('img')).toHaveAttribute('src', user.photo_url);
  });

  it('использует account row под брендом как единственный desktop-вход в профиль без dialog', () => {
    navigation.path = '/app';
    render(<AppShell section="profile">Содержимое</AppShell>);

    const profileLink = screen.getByRole('link', { name: 'Профиль и настройки' });
    expect(profileLink).toHaveAttribute('href', '/app?section=profile');
    expect(profileLink).toHaveAttribute('aria-current', 'page');
    expect(profileLink.closest('.app-bottom-nav__profile-slot')).toBeInTheDocument();
    expect(profileLink.closest('nav')).toHaveAccessibleName('Основная навигация');
    expect(screen.queryByRole('link', { name: /^Профиль$/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Открыть профиль и настройки' }),
    ).not.toBeInTheDocument();
    expect(document.getElementById('appMorePanel')).not.toBeInTheDocument();
  });

  it('закрывает mobile sheet и переносит focus в desktop account row на breakpoint 900px', async () => {
    const resize = stubViewport(899, true);
    navigation.path = '/app';
    render(<AppShell section="today">Содержимое</AppShell>);

    fireEvent.click(screen.getByRole('button', { name: 'Открыть профиль и настройки' }));
    expect(screen.getByRole('dialog', { name: 'Профиль и настройки' })).toBeInTheDocument();
    expect(document.body.style.position).toBe('fixed');

    resize(900);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(document.body.style.position).toBe('');
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Профиль и настройки' })).toHaveFocus(),
    );

    resize(899);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Открыть профиль и настройки' })).toHaveAttribute(
        'aria-expanded',
        'false',
      ),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('не перехватывает focus при обычном desktop resize без открытого sheet', async () => {
    const resize = stubViewport(900);
    render(
      <AppShell section="today">
        <button type="button">Контроль focus</button>
      </AppShell>,
    );

    const control = screen.getByRole('button', { name: 'Контроль focus' });
    control.focus();
    resize(1100);

    await waitFor(() => expect(control).toHaveFocus());
  });
});
