import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { QuickAddPlacementContext } from './QuickAddPlacementContext';
import {
  AppLink,
  coachPathForTab,
  coachTabFromSearch,
  safeTrainerReturnPath,
  useNavigation,
  type CoachTab,
} from '../shared/navigation/router';
import { AppThemeToggle } from '../shared/ui/AppThemeToggle';
import { glassProps } from '../shared/ui/Glass';
import { BrandLockup } from '../shared/ui/BrandLogo';
import { AppNavigationIcon, type AppNavigationIconName } from './AppNavigationIcon';
import { useOptionalAuth } from './AuthProvider';
import { useTelegramOverlayBackButton } from '../shared/telegram/useTelegramOverlayBackButton';
import { useDocumentScrollLock } from '../shared/ui/useModalA11y';
import { useMotionPresence } from '../shared/ui/useMotionPresence';
import {
  AccountAvatar,
  AccountIdentity,
  accountRoleLabel,
} from '../shared/account/AccountIdentity';
import { usePwa } from '../shared/pwa/PwaProvider';
import {
  DEFAULT_QUICK_ADD_ACTIONS,
  QuickAddTrigger,
  QuickAddSheet,
  type QuickAddAction,
} from './QuickAddSheet';
import { AiCoachWorkspaceProvider } from '../features/ai/AiCoachWorkspace';
import { TrainerModeSwitch } from '../features/trainer/TrainerModeSwitch';
import {
  productEventSurface,
  trackProductEvent,
  type ProductSection,
} from '../shared/analytics/productEvents';

export type AppSection = 'today' | 'progress' | 'programs' | 'catalog' | 'nutrition' | 'profile';

const APP_DESTINATIONS: ReadonlyArray<{
  section: AppSection;
  label: string;
  icon: AppNavigationIconName;
}> = [
  { section: 'today', label: 'Сегодня', icon: 'today' },
  { section: 'programs', label: 'План', icon: 'plan' },
  { section: 'nutrition', label: 'Питание', icon: 'nutrition' },
  { section: 'progress', label: 'Прогресс', icon: 'progress' },
];

export const TRAINER_DESTINATIONS: ReadonlyArray<{
  key: CoachTab;
  label: string;
  icon: AppNavigationIconName;
  to: string;
}> = [
  { key: 'today', label: 'Сегодня', icon: 'today', to: '/coach' },
  { key: 'clients', label: 'Клиенты', icon: 'coach', to: '/coach?tab=clients' },
  { key: 'programs', label: 'Программы', icon: 'plan', to: '/coach?tab=programs' },
  { key: 'tools', label: 'Ещё', icon: 'more', to: '/coach?tab=tools' },
];

function personalDestinationWithTrainerReturn(to: string, search: string): string {
  const returnTo = safeTrainerReturnPath(new URLSearchParams(search).get('trainer_return'));
  if (!returnTo) return to;
  try {
    const destination = new URL(to, window.location.origin);
    if (destination.origin !== window.location.origin || destination.pathname !== '/app') {
      return to;
    }
    destination.searchParams.set('trainer_return', returnTo);
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return to;
  }
}

export interface DemoAppShellConfig {
  activeSection: string;
  brandTo: string;
  destinations: ReadonlyArray<{
    key: string;
    label: string;
    icon: AppNavigationIconName;
    to: string;
    mobileHidden?: boolean;
  }>;
  displayName: string;
  exitTo: string;
  accountTo?: string;
  accountLabel?: string;
  menuTitle?: string;
  minimalUtility?: boolean;
  moreLinks: ReadonlyArray<{ label: string; to: string; onClick?: () => void }>;
  quickAddLinks?: ReadonlyArray<QuickAddAction>;
  trainerNavigation?: {
    activeTab: CoachTab;
    destinations: ReadonlyArray<{
      key: CoachTab;
      label: string;
      icon: AppNavigationIconName;
      to: string;
    }>;
  };
  trainerReturnTo?: string;
  trainerPersonalTo?: string;
  onNavigate?: (to: string) => void;
  onReset(): void;
  resetDisabled?: boolean;
}

function mobileNavigationMatches(): boolean {
  return window.matchMedia?.('(max-width: 899px)').matches ?? window.innerWidth < 900;
}

function analyticsSectionForLocation(
  path: string,
  section: AppSection | undefined,
): ProductSection {
  if (path === '/coach') return 'coach';
  if (path === '/admin') return 'admin';
  return section ?? 'today';
}

function analyticsSectionForDestination(to: string): ProductSection | null {
  try {
    const destination = new URL(to, window.location.origin);
    if (destination.pathname === '/coach') return 'coach';
    if (destination.pathname === '/admin') return 'admin';
    if (destination.pathname !== '/app') return null;
    const destinationSection = destination.searchParams.get('section');
    return destinationSection === 'today' ||
      destinationSection === 'progress' ||
      destinationSection === 'programs' ||
      destinationSection === 'nutrition' ||
      destinationSection === 'catalog' ||
      destinationSection === 'profile'
      ? destinationSection
      : 'today';
  } catch {
    return null;
  }
}

function useMobileNavigation(beforeChange?: () => void): boolean {
  const [mobile, setMobile] = useState(mobileNavigationMatches);
  const previousMobile = useRef(mobile);

  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 899px)');
    const sync = () => {
      const next = media?.matches ?? window.innerWidth < 900;
      if (previousMobile.current !== next) {
        beforeChange?.();
        previousMobile.current = next;
      }
      setMobile(next);
    };
    media?.addEventListener?.('change', sync);
    window.addEventListener('resize', sync);
    sync();
    return () => {
      media?.removeEventListener?.('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, [beforeChange]);

  return mobile;
}

function PwaInstallPrompt() {
  const pwa = usePwa();
  const { markInstallOptionShown, recordAppValue, shouldShowInstallPrompt } = pwa;
  const shownRef = useRef(false);

  useEffect(() => {
    recordAppValue();
  }, [recordAppValue]);

  useEffect(() => {
    if (shouldShowInstallPrompt && !shownRef.current) {
      shownRef.current = true;
      markInstallOptionShown();
    }
  }, [markInstallOptionShown, shouldShowInstallPrompt]);

  if (!shouldShowInstallPrompt) return null;

  return (
    <aside
      className="pwa-install-prompt"
      data-testid="pwa-install-prompt"
      aria-label="Установка приложения"
    >
      <div className="pwa-install-prompt__content">
        <strong>Быстрый возврат к тренировке</strong>
        {pwa.installPromptAvailable ? (
          <p>
            Установите YFC на устройство: приложение откроется отдельным окном и быстрее вернёт вас
            к «Сегодня».
          </p>
        ) : (
          <>
            <p>В Safari добавьте YFC на экран «Домой», чтобы открывать его отдельным окном.</p>
            <ol>
              <li>Нажмите «Поделиться».</li>
              <li>Выберите «На экран Домой».</li>
            </ol>
          </>
        )}
      </div>
      <div className="pwa-install-prompt__actions">
        {pwa.installPromptAvailable && (
          <button type="button" disabled={pwa.installPending} onClick={() => void pwa.install()}>
            {pwa.installPending ? 'Открываем…' : 'Установить'}
          </button>
        )}
        <button type="button" className="secondary" onClick={pwa.dismissInstall}>
          {pwa.installPromptAvailable ? 'Не сейчас' : 'Понятно'}
        </button>
      </div>
    </aside>
  );
}

export function AppShell({
  children,
  demo,
  narrow = false,
  section,
  progressDestination,
  trainerTabs,
}: {
  trainerTabs?: React.ReactNode;
  children: React.ReactNode;
  demo?: DemoAppShellConfig;
  narrow?: boolean;
  section?: AppSection;
  progressDestination?: string;
}) {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const logout = auth?.logout;
  const { path, search } = useNavigation();
  const analyticsSection = analyticsSectionForLocation(path, section);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreOpenRef = useRef(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddTarget, setQuickAddTarget] = useState<HTMLDivElement | null>(null);
  const quickAddAnchor = useRef<HTMLDivElement>(null);
  const [quickAddHost] = useState(() => {
    const host = document.createElement('div');
    host.style.display = 'contents';
    return host;
  });
  const pendingQuickAddFocus = useRef<HTMLElement | null>(null);
  const registerQuickAddTarget = useCallback(
    (node: HTMLDivElement | null) => {
      if (
        !node &&
        document.activeElement instanceof HTMLElement &&
        quickAddHost.contains(document.activeElement)
      ) {
        pendingQuickAddFocus.current = document.activeElement;
      }
      setQuickAddTarget(node);
    },
    [quickAddHost],
  );
  const morePresence = useMotionPresence({
    closingAnimationName: 'app-more-backdrop-out',
    openingAnimationName: 'app-more-panel-in',
  });
  const hideMorePresence = morePresence.hide;
  const morePanelRef = useRef<HTMLDivElement>(null);
  const moreTriggerRef = useRef<HTMLElement | null>(null);
  const displayName =
    demo?.displayName ||
    user?.profile?.full_name ||
    user?.first_name ||
    user?.username ||
    'Пользователь';
  const accountRole = accountRoleLabel(Boolean(user?.is_root), Boolean(user?.is_coach));
  const secondaryActive = section === 'catalog' || section === 'profile';
  const isMiniApp = Boolean(window.Telegram?.WebApp?.initData);
  const focusedTrainerTab = useRef<string | null>(null);
  const pendingTrainerFocus = useRef<string | null>(null);
  const captureTrainerFocus = useCallback(() => {
    pendingTrainerFocus.current = focusedTrainerTab.current;
  }, []);
  const mobileNavigation = useMobileNavigation(captureTrainerFocus);
  const renderedMobileNavigation = useRef(mobileNavigation);
  const trainerWorkspace = Boolean(
    demo?.trainerNavigation || (!demo && user?.is_coach && path === '/coach'),
  );
  const desktopTrainerNavigation =
    trainerWorkspace && !mobileNavigation && (!isMiniApp || Boolean(demo?.trainerNavigation));
  const demoTrainerWorkspace = Boolean(demo?.trainerNavigation);
  const [personalLinks, setPersonalLinks] = useState(false);
  const preserveTrainerFocus = trainerWorkspace && (!isMiniApp || demoTrainerWorkspace);
  const currentTrainerTab = useRef(coachTabFromSearch(search));
  useLayoutEffect(() => {
    renderedMobileNavigation.current = mobileNavigation;
    currentTrainerTab.current = demo?.trainerNavigation?.activeTab ?? coachTabFromSearch(search);
  }, [demo?.trainerNavigation?.activeTab, mobileNavigation, search]);
  // A returning trainer can focus the tab as soon as the route commits.
  useLayoutEffect(() => {
    if (!preserveTrainerFocus) return;
    const trackFocus = (event: FocusEvent) => {
      const focused = event.target instanceof Element ? event.target : null;
      if (
        focused === document.body &&
        mobileNavigationMatches() !== renderedMobileNavigation.current
      )
        return;
      const tabs = Array.from(document.querySelectorAll('.coach-os-desktop-nav [role="tab"]'));
      const tabIndex = focused ? tabs.indexOf(focused) : -1;
      const mobileTab = focused?.getAttribute('data-trainer-tab');
      focusedTrainerTab.current =
        tabIndex >= 0
          ? (['today', 'clients', 'programs', 'tools'][tabIndex] ?? null)
          : (mobileTab ?? (focused?.closest('#appBottomNav') ? currentTrainerTab.current : null));
    };
    const clearOnPointer = (event: PointerEvent) => {
      if (
        !(event.target instanceof Element) ||
        !event.target.closest('.coach-os-desktop-nav, [data-trainer-tab]')
      )
        focusedTrainerTab.current = null;
    };
    document.addEventListener('focusin', trackFocus);
    document.addEventListener('pointerdown', clearOnPointer);
    return () => {
      document.removeEventListener('focusin', trackFocus);
      document.removeEventListener('pointerdown', clearOnPointer);
      focusedTrainerTab.current = null;
      pendingTrainerFocus.current = null;
    };
  }, [preserveTrainerFocus]);
  useLayoutEffect(() => {
    const key = pendingTrainerFocus.current;
    if (!preserveTrainerFocus || !key) return;
    const index = ['today', 'clients', 'programs', 'tools'].indexOf(key);
    const findTab = () =>
      mobileNavigation
        ? document.querySelector<HTMLElement>(`[data-trainer-tab="${key}"]`)
        : document.querySelectorAll<HTMLElement>('.coach-os-desktop-nav [role="tab"]')[index];
    const previousFocus = document.activeElement;
    const restore = (target: HTMLElement) => {
      if (pendingTrainerFocus.current !== key) return;
      pendingTrainerFocus.current = null;
      const active = document.activeElement;
      if (active === document.body || active === previousFocus || active === target) {
        target.focus({ preventScroll: true });
      }
    };
    const target = findTab();
    if (target && !demoTrainerWorkspace) {
      restore(target);
      return;
    }
    // A lazy trainer tab may mount after the breakpoint transition.
    let frame = 0;
    const observer = new MutationObserver(scheduleFocus);
    function scheduleFocus() {
      const tab = findTab();
      if (!tab || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!tab.isConnected) {
          scheduleFocus();
          return;
        }
        observer.disconnect();
        restore(tab);
      });
    }
    observer.observe(document.body, { childList: true, subtree: true });
    scheduleFocus();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [demo?.trainerNavigation, demoTrainerWorkspace, mobileNavigation, preserveTrainerFocus]);
  const personalWorkspace = Boolean(
    demo?.trainerReturnTo || (!demo && user?.is_coach && path === '/app' && section),
  );
  const trainerReturnTo = personalWorkspace
    ? safeTrainerReturnPath(new URLSearchParams(search).get('trainer_return'))
    : null;
  const shellDestinations =
    trainerWorkspace && !desktopTrainerNavigation
      ? (demo?.trainerNavigation?.destinations ?? TRAINER_DESTINATIONS)
      : (demo?.destinations ?? APP_DESTINATIONS);
  const personalSearch = desktopTrainerNavigation
    ? `?trainer_return=${encodeURIComponent(coachPathForTab(coachTabFromSearch(search)))}`
    : search;
  const quickAddLinks = demo?.quickAddLinks ?? DEFAULT_QUICK_ADD_ACTIONS;
  const brandTo = demo?.brandTo ?? '/app?section=today';
  const resolvedBrandTo = demo
    ? brandTo
    : personalDestinationWithTrainerReturn(brandTo, personalSearch);
  const shellVisible = Boolean(user || demo);
  const quickAddVisible =
    shellVisible &&
    !demo?.trainerNavigation &&
    (Boolean(demo) || section !== undefined || (mobileNavigation && path === '/admin'));
  const embeddedQuickAddVisible = quickAddVisible && mobileNavigation;
  const floatingQuickAddVisible = quickAddVisible && !embeddedQuickAddVisible;
  const inlineQuickAdd = Boolean(quickAddTarget && !demo && section === 'progress');
  useLayoutEffect(() => {
    if (!floatingQuickAddVisible) {
      quickAddHost.remove();
      return;
    }
    const target = inlineQuickAdd && quickAddTarget ? quickAddTarget : quickAddAnchor.current;
    if (!target || target.contains(quickAddHost)) return;
    const focused = quickAddHost.contains(document.activeElement)
      ? document.activeElement
      : document.activeElement === document.body
        ? pendingQuickAddFocus.current
        : null;
    target.appendChild(quickAddHost);
    if (focused instanceof HTMLElement && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }
    pendingQuickAddFocus.current = null;
  }, [floatingQuickAddVisible, inlineQuickAdd, quickAddHost, quickAddTarget]);
  useEffect(() => () => quickAddHost.remove(), [quickAddHost]);
  const morePresent = moreOpen || morePresence.present;
  const moreSurfacePresent = morePresent && (Boolean(demo) || mobileNavigation);
  const accountDestinations = [
    {
      key: 'catalog',
      label: 'Упражнения',
      to: '/app?section=catalog',
      icon: 'catalog' as const,
      desktopGroup: 'resources' as const,
      visible: true,
    },
    {
      key: 'profile',
      label: 'Профиль и настройки',
      to: '/app?section=profile',
      icon: 'profile' as const,
      desktopGroup: null,
      visible: true,
    },
    {
      key: 'coach',
      label: 'Кабинет тренера',
      desktopLabel: 'Тренер',
      to: '/coach',
      icon: 'coach' as const,
      desktopGroup: 'workspaces' as const,
      visible: Boolean(user?.is_coach) && (!trainerWorkspace || desktopTrainerNavigation),
    },
    {
      key: 'admin',
      label: 'Администрирование',
      desktopLabel: 'Админ-панель',
      to: '/admin',
      icon: 'admin' as const,
      desktopGroup: 'workspaces' as const,
      visible: Boolean(user?.is_root) && !isMiniApp,
    },
  ].filter((destination) => destination.visible);
  const morePhase = moreOpen && morePresence.phase === 'closed' ? 'open' : morePresence.phase;
  const showPwaInstallPrompt = Boolean(
    !demo && user && shellVisible && path === '/app' && section === 'today',
  );

  const trackSectionNavigation = (to: string) => {
    if (demo) return;
    const destinationSection = analyticsSectionForDestination(to);
    if (!destinationSection || destinationSection === analyticsSection) return;
    trackProductEvent({
      name: 'section_navigation_selected',
      surface: productEventSurface(),
      from_section: analyticsSection,
      to_section: destinationSection,
    });
  };
  const closeMore = useCallback(
    (restoreFocus = false) => {
      moreOpenRef.current = false;
      setMoreOpen(false);
      hideMorePresence();
      if (restoreFocus) moreTriggerRef.current?.focus();
    },
    [hideMorePresence],
  );
  const openMore = (trigger?: HTMLElement) => {
    if (trigger) moreTriggerRef.current = trigger;
    moreOpenRef.current = true;
    setMoreOpen(true);
    morePresence.show();
  };
  useEffect(() => {
    moreOpenRef.current = moreOpen;
  }, [moreOpen]);
  const openQuickAdd = () => {
    if (moreOpen) closeMore();
    setQuickAddOpen(true);
  };
  useTelegramOverlayBackButton(moreSurfacePresent, () => closeMore(true));

  useDocumentScrollLock(moreSurfacePresent);

  useEffect(() => {
    const root = document.documentElement;
    const navigation = document.getElementById('appBottomNav');
    if (!navigation) {
      root.style.removeProperty('--app-bottom-nav-height');
      return;
    }

    const syncNavigationHeight = () => {
      const height = mobileNavigationMatches()
        ? `${navigation.getBoundingClientRect().height}px`
        : '0px';
      if (root.style.getPropertyValue('--app-bottom-nav-height') !== height) {
        root.style.setProperty('--app-bottom-nav-height', height);
      }
    };

    let disposed = false;
    let rootFontSize = getComputedStyle(root).fontSize;
    const syncDockLayout = () => {
      const coachDock = trainerWorkspace && mobileNavigation;
      if (disposed || (!embeddedQuickAddVisible && !coachDock)) return;
      const labels = Array.from(
        navigation.querySelectorAll<HTMLElement>('.app-bottom-nav__primary .app-bottom-nav__label'),
      );
      const primary = navigation.querySelector<HTMLElement>('.app-bottom-nav__primary');
      if (!primary || labels.length !== 4) return;
      const layout = coachDock ? navigation : primary;
      const navStyle = getComputedStyle(layout);
      const width =
        layout.clientWidth - parseFloat(navStyle.paddingLeft) - parseFloat(navStyle.paddingRight);
      const gap = parseFloat(navStyle.columnGap) || 0;
      const need = Math.max(
        44,
        ...labels.map((label) => {
          const range = document.createRange();
          range.selectNodeContents(label);
          return (
            Math.ceil(
              typeof range.getBoundingClientRect === 'function'
                ? range.getBoundingClientRect().width
                : label.scrollWidth,
            ) + 2
          );
        }),
      );
      const largeText = parseFloat(getComputedStyle(labels[0]!).fontSize) >= 20;
      const horizontal = !coachDock && largeText && (width - gap) / 2 >= need + 25;
      const standardText =
        !coachDock && parseFloat(getComputedStyle(root).fontSize) <= 16 && window.innerWidth >= 320;
      const availableColumns = window.innerWidth < 320 ? [2, 1] : [4, 2, 1];
      const columns = standardText
        ? 4
        : horizontal
          ? 2
          : (availableColumns.find((count) => (width - (count - 1) * gap) / count >= need) ?? 1);
      const orientation = horizontal
        ? 'horizontal'
        : columns === 1
          ? width >= need + 25
            ? 'single-horizontal'
            : 'single-mixed'
          : 'vertical';
      const reflow = parseFloat(getComputedStyle(root).fontSize) >= 24 || window.innerWidth < 320;
      if (navigation.dataset.dockColumns !== String(columns)) {
        navigation.dataset.dockColumns = String(columns);
      }
      if (navigation.dataset.dockOrientation !== orientation) {
        navigation.dataset.dockOrientation = orientation;
      }
      if (navigation.dataset.dockReflow !== String(reflow)) {
        navigation.dataset.dockReflow = String(reflow);
      }
    };
    const sync = () => {
      if (disposed) return;
      syncDockLayout();
      syncNavigationHeight();
    };
    const rootObserver = new MutationObserver(() => {
      const current = getComputedStyle(root).fontSize;
      if (current !== rootFontSize) {
        rootFontSize = current;
        sync();
      }
    });
    const selectionObserver = new MutationObserver(sync);
    rootObserver.observe(root, { attributes: true, attributeFilter: ['style', 'class'] });
    selectionObserver.observe(navigation, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current'],
    });
    sync();
    window.addEventListener('resize', sync);
    document.fonts?.addEventListener('loadingdone', sync);
    void document.fonts?.ready.then(sync);
    let resizeObserverFrame: number | null = null;
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (resizeObserverFrame !== null) return;
            resizeObserverFrame = window.requestAnimationFrame(() => {
              resizeObserverFrame = null;
              sync();
            });
          });
    observer?.observe(navigation);
    navigation
      .querySelectorAll<HTMLElement>('.app-bottom-nav__primary .app-bottom-nav__label')
      .forEach((label) => observer?.observe(label));

    return () => {
      disposed = true;
      observer?.disconnect();
      if (resizeObserverFrame !== null) window.cancelAnimationFrame(resizeObserverFrame);
      rootObserver.disconnect();
      selectionObserver.disconnect();
      window.removeEventListener('resize', sync);
      document.fonts?.removeEventListener('loadingdone', sync);
      delete navigation.dataset.dockColumns;
      delete navigation.dataset.dockOrientation;
      delete navigation.dataset.dockReflow;
      root.style.removeProperty('--app-bottom-nav-height');
    };
  }, [mobileNavigation, shellVisible, embeddedQuickAddVisible, trainerWorkspace]);

  useEffect(() => {
    if (moreOpen) {
      morePanelRef.current?.querySelector<HTMLElement>('button, a')?.focus();
    }
  }, [moreOpen]);

  useEffect(() => {
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !moreOpenRef.current) return;
      event.preventDefault();
      closeMore(true);
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [closeMore]);

  useEffect(() => {
    if (demo) return;
    const closeAtDesktopBreakpoint = () => {
      if (mobileNavigationMatches() || !moreOpenRef.current) return;
      closeMore();
      window.requestAnimationFrame(() => {
        const accountLink = document.getElementById('appAccountProfileLink');
        const railBrand = document.querySelector<HTMLElement>(
          '#appBottomNav .app-bottom-nav__brand',
        );
        (accountLink ?? railBrand)?.focus();
      });
    };
    window.addEventListener('resize', closeAtDesktopBreakpoint);
    return () => window.removeEventListener('resize', closeAtDesktopBreakpoint);
  }, [closeMore, demo]);

  if (!demo && !auth) {
    throw new Error('AppShell must be used inside AuthProvider unless demo config is provided');
  }

  const handleMoreKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'),
    ).filter((element) => element.offsetParent !== null);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <AiCoachWorkspaceProvider>
      <div className="app-shell app-shell--design-v2">
        {shellVisible && mobileNavigation && (
          <header className={`app-mobile-header${demo ? ' app-mobile-header--demo' : ''}`}>
            <AppLink
              className="app-mobile-header__brand"
              to={resolvedBrandTo}
              aria-label={demo ? 'Your Fitness Coach — демо' : 'Your Fitness Coach — сегодня'}
            >
              <BrandLockup markClassName="app-mobile-header__brand-mark" />
            </AppLink>
            <button
              id={demo ? 'appMoreButton' : 'appProfileButton'}
              type="button"
              className={`app-mobile-header__profile${moreOpen || secondaryActive ? ' is-active' : ''}`}
              aria-expanded={moreOpen}
              aria-controls="appMorePanel"
              aria-label={demo ? 'Сценарии' : 'Открыть профиль и настройки'}
              onClick={(event) => (moreOpen ? closeMore() : openMore(event.currentTarget))}
            >
              {demo ? (
                <AppNavigationIcon name="more" />
              ) : (
                <AccountAvatar
                  className="app-bottom-nav__avatar"
                  customAvatarVersion={user?.custom_avatar?.updated_at}
                  name={displayName}
                  photoUrl={user?.photo_url}
                />
              )}
            </button>
          </header>
        )}
        {shellVisible && !mobileNavigation && (
          <header className="app-desktop-header">
            <div className="app-desktop-header__workspace">
              <span>Рабочее пространство</span>
              <strong>
                {trainerWorkspace || demo?.activeSection === 'trainer'
                  ? 'Клиенты'
                  : path === '/admin'
                    ? 'Администрирование'
                    : 'Для себя'}
              </strong>
            </div>
            {floatingQuickAddVisible && <div ref={quickAddAnchor} />}
          </header>
        )}
        {showPwaInstallPrompt && <PwaInstallPrompt />}
        {floatingQuickAddVisible && (
          <>{createPortal(<QuickAddTrigger onOpen={openQuickAdd} />, quickAddHost)}</>
        )}
        {quickAddVisible && (
          <QuickAddSheet
            actions={quickAddLinks}
            desktop={!mobileNavigation}
            onClose={() => setQuickAddOpen(false)}
            open={quickAddOpen}
          />
        )}
        <main id="appContent" className={`container app-shell__content${narrow ? ' narrow' : ''}`}>
          {personalWorkspace && (
            <TrainerModeSwitch
              mode="personal"
              personalDestination={demo?.trainerPersonalTo}
              returnTo={trainerReturnTo ?? undefined}
              trainerDestination={demo?.trainerReturnTo}
            />
          )}
          <QuickAddPlacementContext.Provider value={demo ? null : registerQuickAddTarget}>
            {children}
          </QuickAddPlacementContext.Provider>
        </main>
        {shellVisible && (
          <>
            <nav
              id="appBottomNav"
              {...(embeddedQuickAddVisible ? {} : glassProps('regular', true))}
              className={`app-bottom-nav${demo && !demo.trainerNavigation ? ' app-bottom-nav--demo' : ''}`}
              aria-label="Основная навигация"
              data-workspace={trainerWorkspace && mobileNavigation ? 'coach' : undefined}
            >
              <AppLink
                className="app-bottom-nav__brand"
                to={resolvedBrandTo}
                aria-label={demo ? 'Your Fitness Coach — демо' : 'Your Fitness Coach — сегодня'}
              >
                <BrandLockup markClassName="app-bottom-nav__brand-mark" />
              </AppLink>

              {trainerTabs}
              {(!demo || (!demo.minimalUtility && demo.accountTo)) && (
                <div className="app-bottom-nav__profile-slot">
                  <AppLink
                    id="appAccountProfileLink"
                    data-yfc-choice="compact"
                    to={
                      demo?.accountTo ??
                      personalDestinationWithTrainerReturn('/app?section=profile', personalSearch)
                    }
                    className={`app-desktop-account-entry${
                      (
                        demo
                          ? demo.activeSection === 'profile'
                          : path === '/app' && section === 'profile'
                      )
                        ? ' is-active'
                        : ''
                    }`}
                    aria-current={
                      (
                        demo
                          ? demo.activeSection === 'profile'
                          : path === '/app' && section === 'profile'
                      )
                        ? 'page'
                        : undefined
                    }
                    aria-label={demo?.accountLabel ?? 'Профиль и настройки'}
                    onClick={() => {
                      const destination = demo?.accountTo ?? '/app?section=profile';
                      trackSectionNavigation(destination);
                      demo?.onNavigate?.(destination);
                    }}
                  >
                    <AccountIdentity
                      avatarClassName="app-desktop-account-entry__avatar"
                      className="app-desktop-account-entry__identity"
                      customAvatarVersion={user?.custom_avatar?.updated_at}
                      name={displayName}
                      photoUrl={user?.photo_url}
                      role={accountRole}
                    />
                  </AppLink>
                </div>
              )}

              {desktopTrainerNavigation && trainerTabs && (
                <button
                  type="button"
                  className="app-bottom-nav__btn coach-personal-links"
                  aria-expanded={personalLinks}
                  aria-controls="personal-nav workspace-nav"
                  onClick={() => setPersonalLinks((open) => !open)}
                >
                  <AppNavigationIcon name="profile" />
                  Личные разделы
                </button>
              )}
              <div
                id="personal-nav"
                className="app-bottom-nav__primary"
                {...(embeddedQuickAddVisible ? glassProps('regular') : {})}
              >
                {shellDestinations.map((destination) => {
                  const destinationKey =
                    'section' in destination ? destination.section : destination.key;
                  const rawDestinationTo =
                    'to' in destination
                      ? destination.to
                      : destination.section === 'progress' && progressDestination
                        ? progressDestination
                        : `/app?section=${destination.section}`;
                  const destinationTo = demo
                    ? rawDestinationTo
                    : personalDestinationWithTrainerReturn(rawDestinationTo, personalSearch);
                  const active = demo
                    ? (demo.trainerNavigation && !desktopTrainerNavigation
                        ? demo.trainerNavigation.activeTab
                        : demo.activeSection) === destinationKey
                    : trainerWorkspace && !desktopTrainerNavigation
                      ? path === '/coach' && coachTabFromSearch(search) === destinationKey
                      : path === '/app' && section === destinationKey;
                  return (
                    <AppLink
                      key={destinationKey}
                      to={destinationTo}
                      className={`app-bottom-nav__btn${active ? ' is-active' : ''}${
                        'mobileHidden' in destination && destination.mobileHidden
                          ? ' app-bottom-nav__btn--mobile-hidden'
                          : ''
                      }`}
                      data-yfc-choice="capsule"
                      data-trainer-tab={
                        trainerWorkspace && !desktopTrainerNavigation ? destinationKey : undefined
                      }
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        trackSectionNavigation(destinationTo);
                        demo?.onNavigate?.(destinationTo);
                      }}
                    >
                      <AppNavigationIcon name={destination.icon} />
                      <span className="app-bottom-nav__label">{destination.label}</span>
                    </AppLink>
                  );
                })}
                {demo && !mobileNavigation && (
                  <button
                    id="appMoreButton"
                    type="button"
                    className={`app-bottom-nav__btn app-bottom-nav__more${moreOpen ? ' is-active' : ''}`}
                    aria-expanded={moreOpen}
                    aria-controls="appMorePanel"
                    onClick={(event) => (moreOpen ? closeMore() : openMore(event.currentTarget))}
                  >
                    <AppNavigationIcon name="more" />
                    <span className="app-bottom-nav__label">Сценарии</span>
                  </button>
                )}
              </div>
              {embeddedQuickAddVisible && <QuickAddTrigger inNavigation onOpen={openQuickAdd} />}

              {!demo && (
                <div
                  id="workspace-nav"
                  className="app-bottom-nav__secondary"
                  role="group"
                  aria-label="Дополнительные разделы"
                >
                  {(['resources', 'workspaces'] as const).map((group) => {
                    const destinations = accountDestinations.filter(
                      (destination) => destination.desktopGroup === group,
                    );
                    if (!destinations.length) return null;
                    return (
                      <div className="app-bottom-nav__secondary-group" key={group}>
                        <p className="app-bottom-nav__group-label">
                          {group === 'resources' ? 'Ресурсы' : 'Рабочие пространства'}
                        </p>
                        {destinations.map((destination) => {
                          const active =
                            destination.to === '/coach'
                              ? path === '/coach'
                              : destination.to === '/admin'
                                ? path === '/admin'
                                : path === '/app' && section === destination.key;
                          return (
                            <AppLink
                              key={destination.key}
                              to={personalDestinationWithTrainerReturn(
                                destination.to,
                                personalSearch,
                              )}
                              className={`app-bottom-nav__btn${active ? ' is-active' : ''}`}
                              data-yfc-choice="compact"
                              aria-current={active ? 'page' : undefined}
                              onClick={() =>
                                trackSectionNavigation(
                                  personalDestinationWithTrainerReturn(
                                    destination.to,
                                    personalSearch,
                                  ),
                                )
                              }
                            >
                              <AppNavigationIcon name={destination.icon} />
                              <span className="app-bottom-nav__label">
                                {'desktopLabel' in destination
                                  ? destination.desktopLabel
                                  : destination.label}
                              </span>
                            </AppLink>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="app-bottom-nav__utility">
                <AppThemeToggle navigation />
                {demo ? (
                  demo.minimalUtility ? (
                    <AppLink
                      className="app-bottom-nav__btn app-bottom-nav__utility-action app-bottom-nav__demo-exit"
                      to={demo.exitTo}
                      aria-label="Выйти из демо"
                      title="Выйти из демо"
                    >
                      <AppNavigationIcon name="logout" />
                      <span className="app-bottom-nav__label">Выйти из демо</span>
                    </AppLink>
                  ) : (
                    <div className="app-bottom-nav__account">
                      <AccountAvatar
                        className="app-bottom-nav__avatar"
                        name={displayName}
                        photoUrl={user?.photo_url}
                      />
                      <>
                        <strong className="app-bottom-nav__account-name">{displayName}</strong>
                        <small className="app-bottom-nav__account-role">Отдельная сессия</small>
                      </>
                      <AppLink
                        className="app-bottom-nav__logout"
                        to={demo.exitTo}
                        aria-label="Выйти из демо"
                        title="Выйти из демо"
                      >
                        <AppNavigationIcon name="logout" />
                      </AppLink>
                    </div>
                  )
                ) : (
                  <button
                    type="button"
                    className="app-bottom-nav__btn app-bottom-nav__logout app-bottom-nav__utility-action"
                    onClick={() => void logout?.()}
                    aria-label="Выйти из аккаунта"
                    title="Выйти из аккаунта"
                  >
                    <AppNavigationIcon name="logout" />
                    <span className="app-bottom-nav__label">Выйти</span>
                  </button>
                )}
              </div>
            </nav>

            {moreSurfacePresent && (
              <div
                className="app-more-layer"
                data-motion-phase={morePhase}
                aria-hidden={morePhase === 'closing' || undefined}
                onAnimationEnd={morePresence.onAnimationEnd}
                onMouseDown={(event) => {
                  if (event.target === event.currentTarget) closeMore(true);
                }}
              >
                <div
                  id="appMorePanel"
                  className="app-more-panel"
                  {...glassProps('tinted')}
                  ref={morePanelRef}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="appMoreTitle"
                  aria-hidden={morePhase === 'closing' || undefined}
                  inert={morePhase === 'closing'}
                  onKeyDown={handleMoreKeyDown}
                >
                  <header className="app-more-panel__header">
                    <div className="app-more-panel__account">
                      {demo?.minimalUtility ? (
                        <div className="app-more-panel__demo-heading">
                          <strong id="appMoreTitle">{demo.menuTitle ?? 'Сценарии демо'}</strong>
                          <small>Выберите следующий сценарий</small>
                        </div>
                      ) : (
                        <>
                          <AccountIdentity
                            avatarClassName="app-bottom-nav__avatar"
                            className="app-more-panel__identity"
                            customAvatarVersion={user?.custom_avatar?.updated_at}
                            name={demo?.menuTitle ?? displayName}
                            photoUrl={user?.photo_url}
                            role={demo ? 'Отдельная сессия' : accountRole}
                          />
                          <span className="sr-only" id="appMoreTitle">
                            {demo?.menuTitle ?? (demo ? displayName : 'Профиль и настройки')}
                          </span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      className="app-more-panel__close"
                      onClick={() => closeMore(true)}
                      aria-label="Закрыть меню"
                    >
                      <AppNavigationIcon name="close" />
                    </button>
                  </header>

                  <nav className="app-more-panel__nav" aria-label="Дополнительная навигация">
                    {demo && demo.accountTo && (
                      <AppLink
                        className="app-more-panel__item"
                        to={demo.accountTo}
                        aria-current={demo.activeSection === 'profile' ? 'page' : undefined}
                        onClick={() => closeMore()}
                      >
                        <AppNavigationIcon name="profile" />
                        <span>{demo.accountLabel ?? 'Профиль и настройки'}</span>
                      </AppLink>
                    )}
                    {demo &&
                      demo.moreLinks.map((item) => (
                        <AppLink
                          className="app-more-panel__item"
                          key={item.to}
                          onClick={() => {
                            item.onClick?.();
                            closeMore();
                          }}
                          to={item.to}
                        >
                          <AppNavigationIcon name="plan" />
                          <span>{item.label}</span>
                        </AppLink>
                      ))}
                    {!demo &&
                      accountDestinations.map((destination) => {
                        const active =
                          destination.to === '/coach'
                            ? path === '/coach'
                            : destination.to === '/admin'
                              ? path === '/admin'
                              : path === '/app' && section === destination.key;
                        return (
                          <AppLink
                            key={destination.key}
                            to={personalDestinationWithTrainerReturn(
                              destination.to,
                              personalSearch,
                            )}
                            className="app-more-panel__item"
                            data-yfc-choice="compact"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => {
                              trackSectionNavigation(
                                personalDestinationWithTrainerReturn(
                                  destination.to,
                                  personalSearch,
                                ),
                              );
                              setMoreOpen(false);
                              hideMorePresence();
                            }}
                          >
                            <AppNavigationIcon name={destination.icon} />
                            <span>{destination.label}</span>
                          </AppLink>
                        );
                      })}
                  </nav>

                  <div className="app-more-panel__actions">
                    <AppThemeToggle navigation />
                    {demo ? (
                      <>
                        <button
                          type="button"
                          className="app-more-panel__item"
                          disabled={demo.resetDisabled}
                          onClick={() => {
                            demo.onReset();
                            closeMore();
                          }}
                        >
                          <AppNavigationIcon name="progress" />
                          <span>Начать заново</span>
                        </button>
                        <AppLink
                          className="app-more-panel__item app-more-panel__logout"
                          onClick={() => closeMore()}
                          to={demo.exitTo}
                        >
                          <AppNavigationIcon name="logout" />
                          <span>Выйти из демо</span>
                        </AppLink>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="app-more-panel__item app-more-panel__logout"
                        onClick={() => void logout?.()}
                      >
                        <AppNavigationIcon name="logout" />
                        <span>Выйти из аккаунта</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </AiCoachWorkspaceProvider>
  );
}
