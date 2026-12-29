import type { Profile } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { profileRepository, type UpdateProfileData } from '../repositories/profile.repository';
import { userPreferenceRepository } from '../repositories/user-preference.repository';
import { Errors } from '../utils/errors';

export interface PublicProfile {
  userId: string;
  displayName: string | null;
  bio: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateOwnProfileInput {
  displayName?: string | null;
  bio?: string | null;
}

function toPublicProfile(profile: Profile): PublicProfile {
  return {
    userId: profile.userId,
    displayName: profile.displayName,
    bio: profile.bio,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

/**
 * Ensure a user has at least a minimal profile and default preferences. Used
 * for lazy initialization on authenticated own-profile/preference requests.
 */
async function ensureProfileRecords(userId: string): Promise<Profile> {
  return prisma.$transaction(async (tx) => {
    await profileRepository.createIfMissing(userId, tx);
    await userPreferenceRepository.createIfMissing(userId, tx);
    return profileRepository.findOrThrow(userId, tx);
  });
}

export const profileService = {
  /** Public profile lookup by user id. Does not lazily create profiles. */
  async getPublicProfile(userId: string): Promise<PublicProfile> {
    const profile = await profileRepository.findByUserId(userId);
    if (!profile) {
      throw Errors.notFound('Profile not found.');
    }
    return toPublicProfile(profile);
  },

  /** Return the authenticated caller's profile, creating defaults if needed. */
  async getOwnProfile(userId: string): Promise<PublicProfile> {
    const profile = await ensureProfileRecords(userId);
    return toPublicProfile(profile);
  },

  /** Update only User-owned profile fields for the authenticated caller. */
  async updateOwnProfile(
    userId: string,
    input: UpdateOwnProfileInput,
  ): Promise<PublicProfile> {
    const profile = await prisma.$transaction(async (tx) => {
      await profileRepository.createIfMissing(userId, tx);
      await userPreferenceRepository.createIfMissing(userId, tx);

      const data: UpdateProfileData = {};
      if (input.displayName !== undefined) {
        data.displayName = input.displayName;
      }
      if (input.bio !== undefined) {
        data.bio = input.bio;
      }

      if (Object.keys(data).length === 0) {
        return profileRepository.findOrThrow(userId, tx);
      }

      return profileRepository.update(userId, data, tx);
    });

    return toPublicProfile(profile);
  },
};
