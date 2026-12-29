import type { UserPreference } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { profileRepository } from '../repositories/profile.repository';
import {
  userPreferenceRepository,
  type UpdatePreferenceData,
} from '../repositories/user-preference.repository';

export interface UserPreferences {
  locale: string;
  notificationPreferences: {
    emailEnabled: boolean;
  };
}

export interface UpdateOwnPreferencesInput {
  locale?: string;
  notificationPreferences?: {
    emailEnabled: boolean;
  };
}

function toUserPreferences(preference: UserPreference): UserPreferences {
  return {
    locale: preference.locale,
    notificationPreferences: {
      emailEnabled: preference.emailEnabled,
    },
  };
}

/**
 * Ensure the parent profile and default preference rows exist atomically. The
 * UserPreference.userId foreign key requires a profile row in user_db.
 */
async function ensurePreferenceRecords(userId: string): Promise<UserPreference> {
  return prisma.$transaction(async (tx) => {
    await profileRepository.createIfMissing(userId, tx);
    await userPreferenceRepository.createIfMissing(userId, tx);
    return userPreferenceRepository.findOrThrow(userId, tx);
  });
}

export const preferenceService = {
  /** Return the authenticated caller's preferences, creating defaults if needed. */
  async getOwnPreferences(userId: string): Promise<UserPreferences> {
    const preference = await ensurePreferenceRecords(userId);
    return toUserPreferences(preference);
  },

  /** Update only User-owned preference fields for the authenticated caller. */
  async updateOwnPreferences(
    userId: string,
    input: UpdateOwnPreferencesInput,
  ): Promise<UserPreferences> {
    const preference = await prisma.$transaction(async (tx) => {
      await profileRepository.createIfMissing(userId, tx);
      await userPreferenceRepository.createIfMissing(userId, tx);

      const data: UpdatePreferenceData = {};
      if (input.locale !== undefined) {
        data.locale = input.locale;
      }
      if (input.notificationPreferences !== undefined) {
        data.emailEnabled = input.notificationPreferences.emailEnabled;
      }

      if (Object.keys(data).length === 0) {
        return userPreferenceRepository.findOrThrow(userId, tx);
      }

      return userPreferenceRepository.update(userId, data, tx);
    });

    return toUserPreferences(preference);
  },
};
