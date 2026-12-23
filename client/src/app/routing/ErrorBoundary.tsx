import type { ReactNode } from 'react';
import { Component } from 'react';
import { Alert, Button } from '@/shared/ui';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/** Catches unexpected render errors outside router error elements. */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    };
  }

  override componentDidCatch(error: unknown): void {
    // Keep a concise console trace for local debugging; avoid logging sensitive state.
    console.error('Application render error', error);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="mx-auto max-w-lg px-4 py-16">
          <Alert variant="error" title="Something went wrong">
            <p>{this.state.message}</p>
            <div className="mt-4">
              <Button size="sm" onClick={() => window.location.reload()}>
                Reload
              </Button>
            </div>
          </Alert>
        </div>
      );
    }
    return this.props.children;
  }
}
