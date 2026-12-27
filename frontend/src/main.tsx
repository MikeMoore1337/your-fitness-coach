import { type ComponentType, StrictMode, lazy, Suspense, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from './app/ErrorBoundary';
import { FeedbackProvider } from './shared/ui/FeedbackProvider';
import { GlassInteractions } from './shared/ui/GlassInteractions';
import { OnlineStatus } from './shared/ui/OnlineStatus';
import { LoadingState } from './shared/ui/BootstrapStates';
import { isTelegramLaunch } from './shared/telegram/launch';
import { applyPlatformTheme, useTelegram } from './shared/telegram/useTelegram';
import { NavigationProvider, Redirect, useNavigation } from './shared/navigation/router';
import {
  isPublicKnowledgePath,
  publicKnowledgePathFromLegacyRoute,
} from './shared/navigation/knowledgeRoutes';
import { PwaProvider } from './shared/pwa/PwaProvider';
import { captureFirstTouchAttribution } from './shared/analytics/attribution';
import { LANDING_AUDIENCE_ROUTES } from './pages/landing/landingAudience';
import './styles/legacy.css';
import './styles/fonts.css';
import './styles/design-system.css';
import './styles/liquid-glass.css';

const publicContentRoots = new Set([
  '/training',
  '/programs/full-body-3-days',
  '/nutrition',
  '/calculators/1rm',
  '/progress',
  '/for-trainers',
  '/knowledge',
  '/exercises',
]);

function applyPrivateRouteMetadata(path: string): void {
  void import('./shared/seo/metadata').then(({ applyRouteMetadata }) => {
    if (window.location.pathname === path) applyRouteMetadata(path);
  });
}

function initializeYandexMetrica(): void {
  void import('./shared/analytics/yandexMetrica').then(({ initializeYandexMetrica }) => {
    initializeYandexMetrica();
  });
}

function trackYandexPageView(path: string, title?: string): void {
  void import('./shared/analytics/yandexMetrica').then(({ trackYandexPageView }) => {
    trackYandexPageView(path, title);
  });
}

function setYandexPrivateContentMask(masked: boolean): void {
  document.getElementById('root')?.classList.toggle('ym-hide-content', masked);
}

function isArticleRoute(path: string): boolean {
  return path === '/articles' || path.startsWith('/articles/');
}

function isPublicShareRoute(path: string): boolean {
  return path.startsWith('/share/');
}

function isPublicContentRoute(path: string): boolean {
  return (
    publicContentRoots.has(path) || path.startsWith('/knowledge/') || path.startsWith('/exercises/')
  );
}

function isPublicLandingRoute(path: string): boolean {
  return (
    path === LANDING_AUDIENCE_ROUTES.athlete ||
    path === LANDING_AUDIENCE_ROUTES.athleteAlias ||
    path === LANDING_AUDIENCE_ROUTES.coach
  );
}

// Fetch both modules in parallel. The two landing pages need neither query caches nor auth.
function lazyQueryRoute<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(async () => {
    const [{ default: Page }, { RouteQueries }] = await Promise.all([
      load(),
      import('./app/RouteQueries'),
    ]);
    return {
      default: (props: P) => (
        <RouteQueries>
          <Page {...props} />
        </RouteQueries>
      ),
    };
  });
}

const ProgressReportPage = lazy(() => import('./pages/reports/ProgressReportPage'));
const CoachPage = lazy(() => import('./pages/coach/CoachPage'));
const AdminPage = lazy(() => import('./pages/admin/AdminPage'));
const HermesEditorialBridgePage = lazy(() => import('./pages/admin/HermesEditorialBridgePage'));
const LandingV10AthletePage = lazy(() => import('./pages/landing/LandingV10AthletePage'));
const LandingV10CoachPage = lazy(() => import('./pages/landing/LandingV10CoachPage'));
const DemoPage = lazyQueryRoute(() => import('./pages/demo/DemoPage'));
const PublicContentPage = lazyQueryRoute(() => import('./pages/public/PublicContentPage'));
const PublicSharePage = lazy(() => import('./pages/public/PublicSharePage'));
const ArticlesPage = lazyQueryRoute(() => import('./pages/public/ArticlesPage'));
const PublicKnowledgeRoute = lazyQueryRoute(() => import('./pages/public/PublicKnowledgeRoute'));
const VerifyEmailPage = lazy(() => import('./pages/auth/VerifyEmailPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const JoinCoachPage = lazy(() => import('./pages/join/JoinCoachPage'));
const OnboardingPage = lazy(() => import('./pages/onboarding/OnboardingPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const AuthProvider = lazyQueryRoute(async () => ({
  default: (await import('./app/AuthProvider')).AuthProvider,
}));
const OnboardingGate = lazy(() =>
  import('./app/OnboardingGate').then((module) => ({
    default: module.OnboardingGate,
  })),
);
const AuthenticatedRoute = lazyQueryRoute(async () => ({
  default: (await import('./app/AuthenticatedRoutes')).AuthenticatedRoute,
}));
const AuthenticatedAppPage = lazyQueryRoute(async () => ({
  default: (await import('./app/AuthenticatedAppPage')).AuthenticatedAppPage,
}));
function loadTelegramSdk(): Promise<void> {
  if (!isTelegramLaunch(window.location) || window.Telegram?.WebApp) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://telegram.org/js/telegram-web-app.js';
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => resolve(), { once: true });
    document.head.append(script);
  });
}

function AppRoutes() {
  const { path } = useNavigation();
  const legacyKnowledgePath = publicKnowledgePathFromLegacyRoute(path);
  useEffect(() => {
    if (isPublicLandingRoute(path)) {
      void import('./content/publicContent').then(({ getPublicContentPage }) => {
        if (window.location.pathname !== path) return;
        void import('./shared/seo/metadata').then(({ applyRouteMetadata }) => {
          const metadataPage = path === LANDING_AUDIENCE_ROUTES.athleteAlias ? '/' : path;
          applyRouteMetadata(path, getPublicContentPage(metadataPage));
        });
      });
      return;
    }
    if (!isPublicContentRoute(path) && !isArticleRoute(path) && !isPublicShareRoute(path)) {
      applyPrivateRouteMetadata(path);
    }
  }, [path]);
  if (isPublicLandingRoute(path)) {
    if (path === LANDING_AUDIENCE_ROUTES.coach) return <LandingV10CoachPage />;
    return <LandingV10AthletePage />;
  }
  if (isArticleRoute(path)) return <ArticlesPage />;
  if (isPublicShareRoute(path))
    return (
      <AuthProvider>
        <PublicSharePage />
      </AuthProvider>
    );
  if (path === '/demo') {
    if (isTelegramLaunch(window.location)) return <Redirect to="/app" />;
    return <DemoPage />;
  }
  if (legacyKnowledgePath) {
    return <PublicKnowledgeRoute articlePath={legacyKnowledgePath} legacyRoute />;
  }
  if (isPublicKnowledgePath(path)) {
    return <PublicKnowledgeRoute articlePath={path} />;
  }
  if (isPublicContentRoute(path)) {
    return <PublicContentPage />;
  }
  if (path === '/login')
    return (
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    );
  if (path === '/verify-email')
    return (
      <AuthProvider>
        <VerifyEmailPage />
      </AuthProvider>
    );
  if (path === '/reset-password')
    return (
      <AuthProvider>
        <ResetPasswordPage />
      </AuthProvider>
    );
  if (path.startsWith('/join/')) {
    const token = path.slice('/join/'.length);
    if (/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
      return (
        <AuthenticatedRoute>
          <JoinCoachPage token={token} />
        </AuthenticatedRoute>
      );
    }
  }
  if (path === '/app') return <AuthenticatedAppPage />;
  if (path === '/app/report')
    return (
      <AuthenticatedRoute>
        <OnboardingGate>
          <ProgressReportPage />
        </OnboardingGate>
      </AuthenticatedRoute>
    );
  if (path === '/onboarding')
    return (
      <AuthenticatedRoute>
        <OnboardingPage />
      </AuthenticatedRoute>
    );
  if (path === '/coach')
    return (
      <AuthenticatedRoute>
        <CoachPage />
      </AuthenticatedRoute>
    );
  if (path === '/admin/hermes-bridge') {
    return (
      <AuthenticatedRoute>
        <HermesEditorialBridgePage />
      </AuthenticatedRoute>
    );
  }
  if (path === '/admin') {
    if (isTelegramLaunch(window.location)) return <Redirect to="/app" />;
    return (
      <AuthenticatedRoute>
        <AdminPage />
      </AuthenticatedRoute>
    );
  }
  return <NotFoundPage />;
}

function AnalyticsRuntime() {
  const { path } = useNavigation();
  const publicRoute =
    isPublicLandingRoute(path) ||
    isPublicContentRoute(path) ||
    isArticleRoute(path) ||
    isPublicShareRoute(path);

  const shareRoute = isPublicShareRoute(path);
  const allowPublicContent = publicRoute && !shareRoute;

  useLayoutEffect(() => {
    setYandexPrivateContentMask(!allowPublicContent);
  }, [allowPublicContent]);

  useEffect(() => {
    trackYandexPageView(path, allowPublicContent ? document.title : undefined);
  }, [path, allowPublicContent]);

  return null;
}

function Root() {
  useTelegram();
  return (
    <PwaProvider>
      <ErrorBoundary>
        <FeedbackProvider>
          <GlassInteractions />
          <NavigationProvider>
            <OnlineStatus />
            <AnalyticsRuntime />
            <Suspense
              fallback={
                <main className="container">
                  <LoadingState />
                </main>
              }
            >
              <AppRoutes />
            </Suspense>
          </NavigationProvider>
        </FeedbackProvider>
      </ErrorBoundary>
    </PwaProvider>
  );
}

function renderApp(): void {
  applyPlatformTheme(window.Telegram?.WebApp ?? null);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}

async function bootstrap(): Promise<void> {
  if (isTelegramLaunch(window.location)) {
    await loadTelegramSdk();
  }
  captureFirstTouchAttribution();
  initializeYandexMetrica();
  if (window.location.pathname === '/demo' && isTelegramLaunch(window.location)) {
    const { clearAllDemoSessions } = await import('./features/demo/demoApi');
    clearAllDemoSessions();
  }
  renderApp();
}

void bootstrap();
