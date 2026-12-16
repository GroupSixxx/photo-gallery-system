export type UserRole = "user" | "admin";

export interface AuthenticatedUser {
  id: string;
  email: string | null;
  role: UserRole | null;
}

export interface AuthSessionData {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  expires_at: number | null;
}

export interface AuthResult {
  user: AuthenticatedUser;
  session: AuthSessionData | null;
}

export interface SignUpInput {
  email: string;
  password: string;
  full_name?: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

export interface ProfileRecord {
  id: string;
  full_name: string;
  avatar_url: string | null;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

export interface UpdateProfileInput {
  full_name?: string;
  avatar_url?: string | null;
}

export interface AdminOverview {
  totalProfiles: number;
  totalActivityLogs: number;
  checkedAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      accessToken?: string;
    }
  }
}
