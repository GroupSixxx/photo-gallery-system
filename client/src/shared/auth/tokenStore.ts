import type { AuthTokens } from './types';

const REFRESH_TOKEN_STORAGE_KEY = 'photo-gallery.refresh-token';

let accessToken: string | null = null;
let refreshToken: string | null = readStoredRefreshToken();

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStoredRefreshToken(): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const value = storage.getItem(REFRESH_TOKEN_STORAGE_KEY);
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeStoredRefreshToken(token: string | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (token) {
      storage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
    } else {
      storage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Storage may be unavailable (private mode/quota); the in-memory token still works.
  }
}

/**
 * Access tokens live in memory only; the opaque refresh token is persisted so a
 * page reload can rotate it through `/auth/refresh`. Never log either value.
 */
export const tokenStore = {
  setTokens(tokens: Pick<AuthTokens, 'accessToken' | 'refreshToken'>): void {
    accessToken = tokens.accessToken;
    refreshToken = tokens.refreshToken;
    writeStoredRefreshToken(tokens.refreshToken);
  },

  getAccessToken(): string | null {
    return accessToken;
  },

  getRefreshToken(): string | null {
    if (!refreshToken) {
      refreshToken = readStoredRefreshToken();
    }
    return refreshToken;
  },

  hasRefreshToken(): boolean {
    return this.getRefreshToken() !== null;
  },

  clearTokens(): void {
    accessToken = null;
    refreshToken = null;
    writeStoredRefreshToken(null);
  },
};
