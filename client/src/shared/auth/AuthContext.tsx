import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AUTH_UNAUTHORIZED_EVENT, refreshStoredSession } from '@/shared/api';
import { authApi } from './authApi';
import { tokenStore } from './tokenStore';
import type { AuthUser, LoginInput } from './types';

export interface AuthContextValue {
  user: AuthUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login(input: LoginInput): Promise<AuthUser>;
  logout(): Promise<void>;
  logoutAll(): Promise<void>;
  refreshMe(): Promise<AuthUser | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearSession = useCallback((): void => {
    tokenStore.clearTokens();
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  // Bootstrap: if a persisted refresh token exists, rotate it and load the user.
  useEffect(() => {
    let cancelled = false;

    async function bootstrap(): Promise<void> {
      const hasAccessToken = tokenStore.getAccessToken() !== null;
      if (!hasAccessToken && !tokenStore.hasRefreshToken()) {
        setIsLoading(false);
        return;
      }
      // An in-memory access token may already be present (for example after
      // login during a test or a soft remount); use it directly. On a fresh
      // page load only the refresh token persists, so rotate it first.
      if (!hasAccessToken) {
        const tokens = await refreshStoredSession();
        if (!tokens) {
          if (!cancelled) setIsLoading(false);
          return;
        }
      }
      try {
        const me = await authApi.getMe();
        if (!cancelled) setUser(me.user);
      } catch {
        if (!cancelled) {
          tokenStore.clearTokens();
          setUser(null);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  // Global 401 handler from the HTTP client.
  useEffect(() => {
    function onUnauthorized(): void {
      setUser(null);
      queryClient.clear();
    }
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, onUnauthorized);
  }, [queryClient]);

  const refreshMe = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const me = await authApi.getMe();
      if (mountedRef.current) setUser(me.user);
      return me.user;
    } catch {
      if (mountedRef.current) setUser(null);
      return null;
    }
  }, []);

  const login = useCallback(
    async (input: LoginInput): Promise<AuthUser> => {
      const result = await authApi.login(input);
      tokenStore.setTokens(result);
      setUser(result.user);
      return result.user;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authApi.logout();
    } catch {
      // Local logout must succeed even if the server call fails.
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const logoutAll = useCallback(async (): Promise<void> => {
    try {
      await authApi.logoutAll();
    } finally {
      clearSession();
    }
  }, [clearSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isAuthenticated: user !== null,
      isLoading,
      login,
      logout,
      logoutAll,
      refreshMe,
    }),
    [user, isLoading, login, logout, logoutAll, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return context;
}
