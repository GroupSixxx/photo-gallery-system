import type { ReactElement, ReactNode } from 'react';
import { render, type RenderOptions, type RenderResult } from '@testing-library/react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createQueryClient } from '@/shared/api';
import { AuthProvider } from '@/shared/auth';
import { ToastProvider } from '@/shared/ui';

export interface ProviderOptions extends Omit<RenderOptions, 'wrapper'> {
  route?: string;
  queryClient?: QueryClient;
}

export interface RenderWithProvidersResult extends RenderResult {
  queryClient: QueryClient;
}

/** Render a component with router, query, auth, and toast providers for tests. */
export function renderWithProviders(
  ui: ReactElement,
  options: ProviderOptions = {},
): RenderWithProvidersResult {
  const { route = '/', queryClient = createQueryClient(), ...renderOptions } = options;
  if (!options.queryClient) {
    // Avoid slow retry back-off in tests that exercise error states.
    queryClient.setDefaultOptions({
      queries: { retry: false, refetchOnWindowFocus: false },
      mutations: { retry: false },
    });
  }

  function Wrapper({ children }: { children: ReactNode }): React.JSX.Element {
    return (
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <ToastProvider>
            <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    );
  }

  return { ...render(ui, { wrapper: Wrapper, ...renderOptions }), queryClient };
}
