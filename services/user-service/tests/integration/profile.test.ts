import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { bearer, signTestAccessToken, TEST_OTHER_USER_ID, TEST_USER_ID } from '../helpers/auth';
import { useIntegrationLifecycle } from '../helpers/lifecycle';

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PUBLIC_PROFILE_KEYS = ['bio', 'createdAt', 'displayName', 'updatedAt', 'userId'];

describe('profile endpoints (integration)', () => {
  useIntegrationLifecycle();

  it('GET /api/v1/users/me lazily creates a minimal profile and default preferences', async () => {
    const response = await request(app)
      .get('/api/v1/users/me')
      .set(bearer(signTestAccessToken()));

    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(['data']);
    expect(Object.keys(response.body.data).sort()).toEqual(PUBLIC_PROFILE_KEYS);
    expect(response.body.data).toMatchObject({
      userId: TEST_USER_ID,
      displayName: null,
      bio: null,
    });
    expect(response.body.data.createdAt).toMatch(ISO_TIMESTAMP);
    expect(response.body.data.updatedAt).toMatch(ISO_TIMESTAMP);
    const serialized = JSON.stringify(response.body);
    for (const forbidden of ['email', 'emailVerified', 'accountStatus', 'password', 'token', 'locale', 'notificationPreferences']) {
      expect(serialized).not.toContain(forbidden);
    }

    expect(await prisma.profile.findUnique({ where: { userId: TEST_USER_ID } })).toMatchObject({
      userId: TEST_USER_ID,
      displayName: null,
      bio: null,
    });
    expect(
      await prisma.userPreference.findUnique({ where: { userId: TEST_USER_ID } }),
    ).toMatchObject({ userId: TEST_USER_ID, locale: 'en', emailEnabled: true });
  });

  it('derives own identity exclusively from verified sub, ignoring X-User-Id and body fields', async () => {
    const response = await request(app)
      .get('/api/v1/users/me')
      .set(bearer(signTestAccessToken({ sub: TEST_USER_ID })))
      .set('X-User-Id', TEST_OTHER_USER_ID);

    expect(response.status).toBe(200);
    expect(response.body.data.userId).toBe(TEST_USER_ID);
    expect(await prisma.profile.findUnique({ where: { userId: TEST_OTHER_USER_ID } })).toBeNull();

    const patch = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(signTestAccessToken({ sub: TEST_USER_ID })))
      .set('X-User-Id', TEST_OTHER_USER_ID)
      .send({ displayName: 'Only Token Owner' });

    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({
      userId: TEST_USER_ID,
      displayName: 'Only Token Owner',
    });
    expect(await prisma.profile.findUnique({ where: { userId: TEST_OTHER_USER_ID } })).toBeNull();
  });

  it('PATCH /api/v1/users/me updates only allowed public profile fields', async () => {
    const token = signTestAccessToken();
    const first = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ displayName: '  Alice  ' });

    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ userId: TEST_USER_ID, displayName: 'Alice', bio: null });

    const second = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ bio: '  Landscape photographer  ' });

    expect(second.status).toBe(200);
    expect(second.body.data).toMatchObject({
      userId: TEST_USER_ID,
      displayName: 'Alice',
      bio: 'Landscape photographer',
    });

    const cleared = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ displayName: null, bio: null });

    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toMatchObject({ displayName: null, bio: null });
    expect(await prisma.profile.findUnique({ where: { userId: TEST_USER_ID } })).toMatchObject({
      displayName: null,
      bio: null,
    });
  });

  it('rejects unknown and Auth-owned fields in PATCH /api/v1/users/me and never applies partial updates', async () => {
    const token = signTestAccessToken();
    await request(app).patch('/api/v1/users/me').set(bearer(token)).send({ displayName: 'Original' });

    const forbidden: Array<Record<string, unknown>> = [
      { userId: TEST_OTHER_USER_ID },
      { email: 'changed@example.com' },
      { emailVerified: true },
      { emailVerifiedAt: new Date().toISOString() },
      { accountStatus: 'DISABLED' },
      { password: 'CorrectHorse1' },
      { passwordHash: 'hash' },
      { token: 'abc' },
      { refreshToken: 'refresh' },
      { accessToken: 'access' },
      { unknown: 'field' },
    ];

    for (const field of forbidden) {
      const response = await request(app)
        .patch('/api/v1/users/me')
        .set(bearer(token))
        .send({ displayName: 'Should Not Persist', ...field });

      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(response.body.error.details)).toBe(true);
    }

    const stored = await prisma.profile.findUniqueOrThrow({ where: { userId: TEST_USER_ID } });
    expect(stored.displayName).toBe('Original');
  });

  it('validates field lengths, types, malformed JSON and oversized bodies', async () => {
    const token = signTestAccessToken();
    const tooLongName = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ displayName: 'a'.repeat(101) });
    const tooLongBio = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ bio: 'a'.repeat(501) });
    const wrongType = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ displayName: 42 });

    for (const response of [tooLongName, tooLongBio, wrongType]) {
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const malformed = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .set('Content-Type', 'application/json')
      .send('{"displayName": ');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const oversized = await request(app)
      .patch('/api/v1/users/me')
      .set(bearer(token))
      .send({ bio: 'a'.repeat(20_000) });
    expect(oversized.status).toBe(413);
    expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('GET /api/v1/users/:userId returns only the public profile and validates UUIDs', async () => {
    const token = signTestAccessToken();
    await prisma.profile.create({
      data: {
        userId: TEST_OTHER_USER_ID,
        displayName: 'Bob',
        bio: 'Public bio',
      },
    });
    await prisma.userPreference.create({
      data: { userId: TEST_OTHER_USER_ID, locale: 'en-US', emailEnabled: false },
    });
    await prisma.authUserProjection.create({
      data: {
        userId: TEST_OTHER_USER_ID,
        email: 'bob@example.com',
        emailVerified: true,
        emailVerifiedAt: new Date(),
      },
    });

    const response = await request(app)
      .get(`/api/v1/users/${TEST_OTHER_USER_ID}`)
      .set(bearer(token));

    expect(response.status).toBe(200);
    expect(Object.keys(response.body)).toEqual(['data']);
    expect(Object.keys(response.body.data).sort()).toEqual(PUBLIC_PROFILE_KEYS);
    expect(response.body.data).toMatchObject({
      userId: TEST_OTHER_USER_ID,
      displayName: 'Bob',
      bio: 'Public bio',
    });
    const serialized = JSON.stringify(response.body);
    for (const forbidden of ['bob@example.com', 'email', 'emailVerified', 'accountStatus', 'locale', 'notificationPreferences', 'emailEnabled']) {
      expect(serialized).not.toContain(forbidden);
    }

    const invalid = await request(app).get('/api/v1/users/not-a-uuid').set(bearer(token));
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');

    const absentId = '77777777-7777-4777-8777-777777777777';
    const absent = await request(app).get(`/api/v1/users/${absentId}`).set(bearer(token));
    expect(absent.status).toBe(404);
    expect(absent.body.error.code).toBe('NOT_FOUND');
    expect(await prisma.profile.findUnique({ where: { userId: absentId } })).toBeNull();
  });

  it('handles concurrent first profile requests without duplicate-row errors', async () => {
    const token = signTestAccessToken();
    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app).get('/api/v1/users/me').set(bearer(token)),
      ),
    );

    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(await prisma.profile.count({ where: { userId: TEST_USER_ID } })).toBe(1);
    expect(await prisma.userPreference.count({ where: { userId: TEST_USER_ID } })).toBe(1);
  });
});
