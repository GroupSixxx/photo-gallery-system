import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { authUserProjectionRepository } from '../../src/repositories/auth-user-projection.repository';
import { processedAuthEventRepository } from '../../src/repositories/processed-auth-event.repository';
import { profileRepository } from '../../src/repositories/profile.repository';
import { userPreferenceRepository } from '../../src/repositories/user-preference.repository';
import { preferenceService } from '../../src/services/preference.service';
import { profileService } from '../../src/services/profile.service';
import { isUniqueConstraintViolation } from '../../src/utils/prisma-errors';
import { TEST_EMAIL, TEST_OTHER_USER_ID, TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('user_db PostgreSQL integration', () => {
  useIntegrationLifecycle();

  it('has the initial migration applied and all User-owned tables in user_db_test', async () => {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at FROM _prisma_migrations
    `;
    expect(migrations.some((row) => row.migration_name === '20261221190000_init' && row.finished_at !== null)).toBe(true);

    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `;
    const names = tables.map((row) => row.table_name);
    expect(names).toEqual(expect.arrayContaining(['profiles', 'user_preferences', 'auth_user_projections', 'processed_auth_events']));

    const projectionColumns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'auth_user_projections'
    `;
    expect(projectionColumns.map((column) => column.column_name).sort()).toEqual([
      'created_at',
      'email',
      'email_verified',
      'email_verified_at',
      'registered_at',
      'updated_at',
      'user_id',
    ]);
  });

  it('creates, retrieves and updates profile records and cascades preference deletion', async () => {
    await profileRepository.createIfMissing(TEST_USER_ID);
    expect(await profileRepository.findByUserId(TEST_USER_ID)).toMatchObject({
      userId: TEST_USER_ID,
      displayName: null,
      bio: null,
    });

    await userPreferenceRepository.createIfMissing(TEST_USER_ID);
    expect(await userPreferenceRepository.findByUserId(TEST_USER_ID)).toMatchObject({
      userId: TEST_USER_ID,
      locale: 'en',
      emailEnabled: true,
    });

    const updated = await profileRepository.update(TEST_USER_ID, {
      displayName: 'Alice',
      bio: 'Photographer',
    });
    expect(updated).toMatchObject({ displayName: 'Alice', bio: 'Photographer' });
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(updated.createdAt.getTime());

    await prisma.profile.delete({ where: { userId: TEST_USER_ID } });
    expect(await userPreferenceRepository.findByUserId(TEST_USER_ID)).toBeNull();
    expect(await profileRepository.findByUserId(TEST_USER_ID)).toBeNull();
  });

  it('initializes and updates default preferences owned by user_db only', async () => {
    expect((await preferenceService.getOwnPreferences(TEST_USER_ID)).locale).toBe('en');
    const updated = await preferenceService.updateOwnPreferences(TEST_USER_ID, {
      locale: 'fr',
      notificationPreferences: { emailEnabled: false },
    });
    expect(updated).toEqual({
      locale: 'fr',
      notificationPreferences: { emailEnabled: false },
    });

    const stored = await userPreferenceRepository.findOrThrow(TEST_USER_ID);
    expect(stored.locale).toBe('fr');
    expect(stored.emailEnabled).toBe(false);

    const partial = await preferenceService.updateOwnPreferences(TEST_USER_ID, {
      notificationPreferences: { emailEnabled: true },
    });
    expect(partial).toEqual({
      locale: 'fr',
      notificationPreferences: { emailEnabled: true },
    });
  });

  it('applies Auth projection event operations without resetting verification state', async () => {
    const registeredAt = new Date('2026-12-21T12:00:00.000Z');
    const verifiedAt = new Date('2026-12-21T12:05:00.000Z');

    const registered = await authUserProjectionRepository.upsertFromRegistration({
      userId: TEST_USER_ID,
      email: TEST_EMAIL,
      registeredAt,
    });
    expect(registered).toMatchObject({
      userId: TEST_USER_ID,
      email: TEST_EMAIL,
      emailVerified: false,
      emailVerifiedAt: null,
      registeredAt,
    });

    const verified = await authUserProjectionRepository.markEmailVerified({
      userId: TEST_USER_ID,
      email: TEST_EMAIL,
      verifiedAt,
    });
    expect(verified.emailVerified).toBe(true);
    expect(verified.emailVerifiedAt?.toISOString()).toBe(verifiedAt.toISOString());

    // Replaying registration must not clear verification state.
    const replay = await authUserProjectionRepository.upsertFromRegistration({
      userId: TEST_USER_ID,
      email: 'alice+new@example.com',
      registeredAt,
    });
    expect(replay.emailVerified).toBe(true);
    expect(replay.emailVerifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
    expect(replay.email).toBe('alice+new@example.com');

    // Out-of-order email_verified before registration creates a shell, then
    // registration supplies registeredAt without clearing verified state.
    const shell = await authUserProjectionRepository.markEmailVerified({
      userId: TEST_OTHER_USER_ID,
      email: 'bob@example.com',
      verifiedAt,
    });
    expect(shell.registeredAt).toBeNull();
    expect(shell.emailVerified).toBe(true);
    const lateRegistration = await authUserProjectionRepository.upsertFromRegistration({
      userId: TEST_OTHER_USER_ID,
      email: 'bob@example.com',
      registeredAt,
    });
    expect(lateRegistration.registeredAt?.toISOString()).toBe(registeredAt.toISOString());
    expect(lateRegistration.emailVerified).toBe(true);
  });

  it('enforces ProcessedAuthEvent eventId deduplication under concurrent delivery', async () => {
    const eventId = '44444444-4444-4444-8444-444444444444';
    const input = {
      eventId,
      eventType: 'auth.user.registered',
      eventVersion: 1,
      userId: TEST_USER_ID,
    };

    const first = await processedAuthEventRepository.record(input);
    expect(first.eventId).toBe(eventId);
    expect(first.processedAt).toBeInstanceOf(Date);

    let duplicateError: unknown;
    try {
      await processedAuthEventRepository.record(input);
    } catch (error) {
      duplicateError = error;
    }
    expect(isUniqueConstraintViolation(duplicateError)).toBe(true);

    const concurrentId = '55555555-5555-4555-8555-555555555555';
    const results = await Promise.allSettled([
      processedAuthEventRepository.record({ ...input, eventId: concurrentId }),
      processedAuthEventRepository.record({ ...input, eventId: concurrentId }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') {
      expect(isUniqueConstraintViolation(rejected.reason)).toBe(true);
    }
    expect(await prisma.processedAuthEvent.count({ where: { eventId: concurrentId } })).toBe(1);
    expect((await processedAuthEventRepository.findByEventId(eventId))?.eventType).toBe(
      'auth.user.registered',
    );
  });

  it('rolls back all writes when a transaction fails', async () => {
    const eventId = '66666666-6666-4666-8666-666666666666';

    await expect(
      prisma.$transaction(async (tx) => {
        await profileRepository.createIfMissing(TEST_USER_ID, tx);
        await processedAuthEventRepository.record(
          {
            eventId,
            eventType: 'auth.user.registered',
            eventVersion: 1,
            userId: TEST_USER_ID,
          },
          tx,
        );
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');

    expect(await profileRepository.findByUserId(TEST_USER_ID)).toBeNull();
    expect(await processedAuthEventRepository.findByEventId(eventId)).toBeNull();
  });

  it('handles concurrent lazy initialization and concurrent preference updates safely', async () => {
    const results = await Promise.all([
      profileService.getOwnProfile(TEST_USER_ID),
      preferenceService.getOwnPreferences(TEST_USER_ID),
      profileService.getOwnProfile(TEST_USER_ID),
      preferenceService.getOwnPreferences(TEST_USER_ID),
    ]);

    expect(results).toHaveLength(4);
    expect(await prisma.profile.count({ where: { userId: TEST_USER_ID } })).toBe(1);
    expect(await prisma.userPreference.count({ where: { userId: TEST_USER_ID } })).toBe(1);

    await Promise.all([
      userPreferenceRepository.update(TEST_USER_ID, { locale: 'de' }),
      userPreferenceRepository.update(TEST_USER_ID, { locale: 'es' }),
    ]);
    expect(['de', 'es']).toContain((await userPreferenceRepository.findOrThrow(TEST_USER_ID)).locale);
  });

  it('refuses to run the test database setup script for any non-user_db_test target', () => {
    const wrongName = spawnSync(process.execPath, ['scripts/setup-test-db.mjs'], {
      cwd: process.cwd(),
      env: { ...process.env, TEST_DB_NAME: 'auth_db_test' },
      encoding: 'utf8',
    });
    expect(wrongName.status).not.toBe(0);
    expect(wrongName.stderr).toMatch(/Refusing/);

    const wrongUrl = spawnSync(process.execPath, ['scripts/setup-test-db.mjs'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DATABASE_URL: 'postgresql://user_service:placeholder@127.0.0.1:5436/user_db?schema=public',
      },
      encoding: 'utf8',
    });
    expect(wrongUrl.status).not.toBe(0);
    expect(wrongUrl.stderr).toMatch(/Refusing/);
  });
});
