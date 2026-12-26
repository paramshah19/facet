import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

/**
 * Catches render and lazy-load failures in one area so the rest of the app keeps working and
 * the user sees what happened instead of a blank page.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Facet crashed:', error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const isLoadError = /dynamically imported module|Loading chunk|Failed to fetch/i.test(error.message);
    return (
      <div
        role="alert"
        style={{
          display: 'grid',
          placeItems: 'center',
          height: '100%',
          padding: 24,
          textAlign: 'center',
          background: 'var(--bg-app)',
          color: 'var(--text)',
        }}
      >
        <div style={{ maxWidth: 420 }}>
          <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ color: 'var(--text-muted)', margin: '0 0 16px', lineHeight: 1.5 }}>
            {isLoadError
              ? 'Part of Facet failed to load. This usually happens after an update. Reloading fixes it.'
              : 'Facet hit an unexpected error. Your work is saved up to the last "Saved" status.'}
          </p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '8px 14px',
                borderRadius: 'var(--radius)',
                border: 'none',
                background: 'var(--accent)',
                color: 'var(--accent-contrast)',
                cursor: 'pointer',
              }}
            >
              Reload
            </button>
            <a
              href="/"
              style={{
                padding: '8px 14px',
                borderRadius: 'var(--radius)',
                border: '1px solid var(--border-strong)',
                color: 'var(--text)',
                textDecoration: 'none',
              }}
            >
              Go to files
            </a>
          </div>
          <details style={{ marginTop: 16, color: 'var(--text-faint)', fontSize: 11 }}>
            <summary>Details</summary>
            <pre style={{ whiteSpace: 'pre-wrap', textAlign: 'left' }}>{error.message}</pre>
          </details>
        </div>
      </div>
    );
  }
}
