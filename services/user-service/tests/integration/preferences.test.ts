import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { bearer, signTestAccessToken, TEST_EMAIL, TEST_OTHER_USER_ID, TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

describe('preference endpoints (integration)', () => {
  useIntegrationLifecycle();

  it('GET /api/v1/users/me/preferences lazily initializes defaults without creating an Auth projection', async () => {
    const response = await request(app)
      .get('/api/v1/users/me/preferences')
      .set(bearer(signTestAccessToken()));

    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(['data']);
    expect(response.body.data).toEqual({
      locale: 'en',
      notificationPreferences: { emailEnabled: true },
    });
    expect(Object.keys(response.body.data).sort()).toEqual(['locale', 'notificationPreferences']);
    expect(Object.keys(response.body.data.notificationPreferences)).toEqual(['emailEnabled']);

    expect(await prisma.profile.findUnique({ where: { userId: TEST_USER_ID } })).not.toBeNull();
    expect(await prisma.userPreference.findUnique({ where: { userId: TEST_USER_ID } })).not.toBeNull();
    expect(await prisma.authUserProjection.count()).toBe(0);
  });

  it('PATCH /api/v1/users/me/preferences updates partial fields and returns the updated preference object', async () => {
    const token = signTestAccessToken();

    const localeOnly = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ locale: 'en-US' });
    expect(localeOnly.status).toBe(200);
    expect(localeOnly.body).toEqual({
      data: { locale: 'en-US', notificationPreferences: { emailEnabled: true } },
    });

    const notificationOnly = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ notificationPreferences: { emailEnabled: false } });
    expect(notificationOnly.status).toBe(200);
    expect(notificationOnly.body).toEqual({
      data: { locale: 'en-US', notificationPreferences: { emailEnabled: false } },
    });

    const both = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ locale: 'fr', notificationPreferences: { emailEnabled: true } });
    expect(both.status).toBe(200);
    expect(both.body).toEqual({
      data: { locale: 'fr', notificationPreferences: { emailEnabled: true } },
    });

    expect(await prisma.userPreference.findUniqueOrThrow({ where: { userId: TEST_USER_ID } })).toMatchObject({
      locale: 'fr',
      emailEnabled: true,
    });
  });

  it('rejects unknown, Auth-owned, nested-extra and invalid preference fields', async () => {
    const token = signTestAccessToken();
    await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ locale: 'de', notificationPreferences: { emailEnabled: false } });

    const invalidBodies: Array<Record<string, unknown>> = [
      { locale: 'e' },
      { locale: 'en_US' },
      { locale: 'a'.repeat(17) },
      { locale: 12 },
      { notificationPreferences: { emailEnabled: 'false' } },
      { notificationPreferences: { emailEnabled: false, smsEnabled: true } },
      { userId: TEST_OTHER_USER_ID },
      { email: 'attacker@example.com' },
      { emailVerified: true },
      { emailVerifiedAt: new Date().toISOString() },
      { accountStatus: 'ACTIVE' },
      { password: 'CorrectHorse1' },
      { token: 'abc' },
      { theme: 'dark' },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .patch('/api/v1/users/me/preferences')
        .set(bearer(token))
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(response.body.error.details)).toBe(true);
    }

    expect(await prisma.userPreference.findUniqueOrThrow({ where: { userId: TEST_USER_ID } })).toMatchObject({
      locale: 'de',
      emailEnabled: false,
    });
  });

  it('never modifies read-only Auth projection data when profile/preferences are updated', async () => {
    const token = signTestAccessToken();
    const registeredAt = new Date('2026-12-21T12:00:00.000Z');
    await prisma.authUserProjection.create({
      data: {
        userId: TEST_USER_ID,
        email: TEST_EMAIL,
        emailVerified: false,
        emailVerifiedAt: null,
        registeredAt,
      },
    });

    const patchPreferences = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ locale: 'am', notificationPreferences: { emailEnabled: false } });
    expect(patchPreferences.status).toBe(200);

    const patchProfile = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ displayName: 'Alice', bio: 'Hello' });
    expect(patchProfile.status).toBe(200);

    const projection = await prisma.authUserProjection.findUniqueOrThrow({
      where: { userId: TEST_USER_ID },
    });
    expect(projection).toMatchObject({
      userId: TEST_USER_ID,
      email: TEST_EMAIL,
      emailVerified: false,
      emailVerifiedAt: null,
      registeredAt,
    });
    const responseText = JSON.stringify([patchPreferences.body, patchProfile.body]);
    expect(responseText).not.toContain(TEST_EMAIL);
    expect(responseText).not.toContain('emailVerified');
    expect(responseText).not.toContain('accountStatus');
    expect(responseText).not.toContain('password');
  });

  it('derives preference ownership only from the verified token and ignores client identity hints', async () => {
    const response = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(signTestAccessToken({ sub: TEST_USER_ID })))
      .set('X-User-Id', TEST_OTHER_USER_ID)
      .query({ userId: TEST_OTHER_USER_ID })
      .send({ locale: 'es' });

    expect(response.status).toBe(200);
    expect(await prisma.userPreference.findUnique({ where: { userId: TEST_USER_ID } })).toMatchObject({
      locale: 'es',
    });
    expect(
      await prisma.userPreference.findUnique({ where: { userId: TEST_OTHER_USER_ID } }),
    ).toBeNull();
    expect(await prisma.profile.findUnique({ where: { userId: TEST_OTHER_USER_ID } })).toBeNull();
  });
});
