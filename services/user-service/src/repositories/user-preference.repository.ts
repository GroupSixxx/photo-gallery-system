import type { UserPreference } from '@prisma/client';
import { prisma } from '../lib/prisma';
import type { DbClient } from './types';

export interface UpdatePreferenceData {
  locale?: string;
  emailEnabled?: boolean;
}

export const userPreferenceRepository = {
  async findByUserId(
    userId: string,
    client: DbClient = prisma,
  ): Promise<UserPreference | null> {
    return client.userPreference.findUnique({ where: { userId } });
  },

  async findOrThrow(userId: string, client: DbClient = prisma): Promise<UserPreference> {
    return client.userPreference.findUniqueOrThrow({ where: { userId } });
  },

  /**
   * Insert default preferences if absent without overwriting existing values.
   * The caller must ensure the parent profile row exists first (FK constraint).
   */
  async createIfMissing(userId: string, client: DbClient = prisma): Promise<void> {
    await client.userPreference.createMany({
      data: [{ userId }],
      skipDuplicates: true,
    });
  },

  async update(
    userId: string,
    data: UpdatePreferenceData,
    client: DbClient = prisma,
  ): Promise<UserPreference> {
    return client.userPreference.update({ where: { userId }, data });
  },
};
