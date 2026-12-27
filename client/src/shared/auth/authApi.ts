import { httpClient } from '@/shared/api';
import type {
  LoginInput,
  LoginResponse,
  MeResponse,
  MessageResponse,
  RegisterInput,
  RegisterResponse,
  ResetPasswordInput,
} from './types';

/** Auth Service endpoints (all routed through the API Gateway `/api/v1/auth`). */
export const authApi = {
  register(input: RegisterInput): Promise<RegisterResponse> {
    return httpClient.post<RegisterResponse>('/auth/register', {
      body: input,
      auth: false,
    });
  },

  login(input: LoginInput): Promise<LoginResponse> {
    return httpClient.post<LoginResponse>('/auth/login', {
      body: input,
      auth: false,
      skipAuthRefresh: true,
    });
  },

  verifyEmail(token: string): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>('/auth/verify-email', {
      body: { token },
      auth: false,
    });
  },

  resendVerification(email: string): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>('/auth/resend-verification', {
      body: { email },
      auth: false,
    });
  },

  forgotPassword(email: string): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>('/auth/forgot-password', {
      body: { email },
      auth: false,
    });
  },

  resetPassword(input: ResetPasswordInput): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>('/auth/reset-password', {
      body: input,
      auth: false,
    });
  },

  getMe(): Promise<MeResponse> {
    return httpClient.get<MeResponse>('/auth/me');
  },

  logout(): Promise<void> {
    return httpClient.post<void>('/auth/logout', { responseType: 'void' });
  },

  logoutAll(): Promise<void> {
    return httpClient.post<void>('/auth/logout-all', { responseType: 'void' });
  },
};
