import { httpClient } from '@/shared/api';
import type { DataResponse } from '@/shared/types/api';

export interface PublicProfile {
  userId: string;
  displayName: string | null;
  bio: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserPreferences {
  locale: string;
  notificationPreferences: {
    emailEnabled: boolean;
  };
}

export interface UpdateProfileInput {
  displayName?: string | null;
  bio?: string | null;
}

export interface UpdatePreferencesInput {
  locale?: string;
  notificationPreferences?: {
    emailEnabled: boolean;
  };
}

/** User Service endpoints through the API Gateway `/api/v1/users`. */
export const profileApi = {
  async getOwnProfile(): Promise<PublicProfile> {
    const response = await httpClient.get<DataResponse<PublicProfile>>('/users/me');
    return response.data;
  },

  async updateOwnProfile(input: UpdateProfileInput): Promise<PublicProfile> {
    const response = await httpClient.patch<DataResponse<PublicProfile>>('/users/me', {
      body: input,
    });
    return response.data;
  },

  async getPreferences(): Promise<UserPreferences> {
    const response = await httpClient.get<DataResponse<UserPreferences>>('/users/me/preferences');
    return response.data;
  },

  async updatePreferences(input: UpdatePreferencesInput): Promise<UserPreferences> {
    const response = await httpClient.patch<DataResponse<UserPreferences>>(
      '/users/me/preferences',
      { body: input },
    );
    return response.data;
  },

  async getPublicProfile(userId: string): Promise<PublicProfile> {
    const response = await httpClient.get<DataResponse<PublicProfile>>(
      `/users/${encodeURIComponent(userId)}`,
    );
    return response.data;
  },
};

export const profileQueryKeys = {
  own: ['users', 'me', 'profile'] as const,
  preferences: ['users', 'me', 'preferences'] as const,
  public: (userId: string) => ['users', userId, 'profile'] as const,
};
