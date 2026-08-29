import React from 'react';

// Global error boundary. Catches render-time crashes anywhere below it and shows
// a recoverable screen instead of a white page. Route-level and API-level error
// handling is layered on top of this (Phase 2).
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Phase 13: forward to an error-reporting service.
     
    console.error('Unhandled UI error:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center px-6 bg-background text-foreground">
        <div className="max-w-sm w-full text-center space-y-5">
          <h1 className="font-display font-bold text-xl">Something went wrong</h1>
          <p className="text-sm text-muted-foreground">
            The app hit an unexpected error. Reloading usually fixes it.
          </p>
          <button
            onClick={() => { window.location.href = '/'; }}
            className="w-full py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold"
          >
            Reload VIBES
          </button>
        </div>
      </div>
    );
  }
}
