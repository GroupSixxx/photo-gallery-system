export type AccountStatus = 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
export type UserRole = 'USER' | 'ADMIN';

/** Common Auth Service user object (see services/auth-service/README.md). */
export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  emailVerifiedAt: string | null;
  accountStatus: AccountStatus;
  role?: UserRole;
  createdAt: string;
}

/** Token fields returned by login and refresh. */
export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
}

export interface LoginResponse extends AuthTokens {
  user: AuthUser;
}

export interface RegisterResponse {
  message: string;
  user: AuthUser;
}

export interface MessageResponse {
  message: string;
}

export interface MeResponse {
  user: AuthUser;
}

export interface RegisterInput {
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface ResetPasswordInput {
  token: string;
  newPassword: string;
}
