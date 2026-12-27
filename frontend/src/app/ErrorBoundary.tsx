import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  // WebKit can reuse a failed module preload across a normal reload.
  private failedModules = new Set<string>();

  private rememberFailure = (event: Event) => {
    const link = event.target;
    if (!(link instanceof HTMLLinkElement) || link.rel !== 'modulepreload') return;
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && /^\/assets\/[\w.-]+\.js$/.test(url.pathname))
      this.failedModules.add(url.pathname);
  };

  componentDidMount() {
    window.addEventListener('error', this.rememberFailure, true);
  }

  componentWillUnmount() {
    window.removeEventListener('error', this.rememberFailure, true);
  }

  private recover = async () => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 5000);
    try {
      await Promise.allSettled(
        Array.from(this.failedModules, async (path) => {
          const response = await fetch(path, {
            cache: 'reload',
            mode: 'same-origin',
            redirect: 'error',
            signal: controller.signal,
          });
          await response.arrayBuffer();
        }),
      );
    } finally {
      clearTimeout(timeout);
      window.location.reload();
    }
  };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled application error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="container" role="alert">
        <section className="card error-state fatal-error">
          <h1>Приложение не смогло продолжить работу</h1>
          <p className="muted">
            Обновите экран. Несохранённые черновики форм останутся на устройстве.
          </p>
          <button type="button" onClick={this.recover}>
            Обновить приложение
          </button>
        </section>
      </main>
    );
  }
}
