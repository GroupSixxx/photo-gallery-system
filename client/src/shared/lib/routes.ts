/**
 * Canonical frontend route paths. Feature routes and links use these constants
 * instead of duplicating string literals across feature folders.
 */
export const ROUTES = {
  login: '/login',
  register: '/register',
  verifyEmail: '/verify-email',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',

  gallery: '/gallery',
  mediaDetails: (mediaId: string) => `/media/${encodeURIComponent(mediaId)}`,
  albums: '/albums',
  albumDetails: (albumId: string) => `/albums/${encodeURIComponent(albumId)}`,

  shared: '/shared',
  publicShare: (shareToken: string) => `/share/${encodeURIComponent(shareToken)}`,

  notifications: '/notifications',
  reports: '/reports',
  admin: '/admin',

  settingsProfile: '/settings/profile',
  settingsAccount: '/settings/account',
} as const;

export const DEFAULT_AUTHENTICATED_ROUTE = ROUTES.gallery;
export const LOGIN_ROUTE = ROUTES.login;
