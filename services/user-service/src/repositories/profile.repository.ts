import type { Profile } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface UpdateProfileData {
  displayName?: string | null;
  bio?: string | null;
}

export const profileRepository = {
  async findByUserId(userId: string, client: DbClient = prisma): Promise<Profile | null> {
    return client.profile.findUnique({ where: { userId } });
  },

  async findOrThrow(userId: string, client: DbClient = prisma): Promise<Profile> {
    return client.profile.findUniqueOrThrow({ where: { userId } });
  },

  /**
   * Insert a minimal profile row if absent without touching an existing row.
   * `skipDuplicates` makes concurrent first requests safe.
   */
  async createIfMissing(userId: string, client: DbClient = prisma): Promise<void> {
    await client.profile.createMany({
      data: [{ userId }],
      skipDuplicates: true,
    });
  },

  async update(
    userId: string,
    data: UpdateProfileData,
    client: DbClient = prisma,
  ): Promise<Profile> {
    return client.profile.update({ where: { userId }, data });
  },
};
