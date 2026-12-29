import { describe, expect, it } from 'vitest';
import { updatePreferencesBodySchema } from '../../src/validators/preferences.validators';
import { updateProfileBodySchema } from '../../src/validators/profile.validators';

describe('profile update validator', () => {
  it('accepts nullable trimmed displayName and bio at their maximum lengths', () => {
    const parsed = updateProfileBodySchema.parse({
      displayName: '  Alice  ',
      bio: ` ${'b'.repeat(500)} `,
    });
    expect(parsed).toEqual({ displayName: 'Alice', bio: 'b'.repeat(500) });
    expect(updateProfileBodySchema.parse({ displayName: null, bio: null })).toEqual({
      displayName: null,
      bio: null,
    });
  });

  it('rejects overlong displayName/bio and non-string values', () => {
    expect(updateProfileBodySchema.safeParse({ displayName: 'a'.repeat(101) }).success).toBe(false);
    expect(updateProfileBodySchema.safeParse({ bio: 'a'.repeat(501) }).success).toBe(false);
    expect(updateProfileBodySchema.safeParse({ displayName: 123 }).success).toBe(false);
    expect(updateProfileBodySchema.safeParse({ bio: { text: 'hi' } }).success).toBe(false);
  });

  it('rejects Auth-owned and unknown fields', () => {
    const forbidden: Array<Record<string, unknown>> = [
      { userId: '11111111-1111-4111-8111-111111111111' },
      { email: 'attacker@example.com' },
      { emailVerified: true },
      { emailVerifiedAt: new Date().toISOString() },
      { accountStatus: 'DISABLED' },
      { password: 'CorrectHorse1' },
      { passwordHash: 'hash' },
      { token: 'token' },
      { role: 'admin' },
      { avatarUrl: 'https://example.com/a.png' },
    ];

    for (const field of forbidden) {
      expect(updateProfileBodySchema.safeParse(field).success).toBe(false);
    }
  });
});

describe('preferences update validator', () => {
  it('accepts partial locale and notificationPreferences updates', () => {
    expect(updatePreferencesBodySchema.parse({ locale: 'en' })).toEqual({ locale: 'en' });
    expect(updatePreferencesBodySchema.parse({ locale: 'en-US' })).toEqual({ locale: 'en-US' });
    expect(updatePreferencesBodySchema.parse({ locale: 'zh-Hant-TW' })).toEqual({
      locale: 'zh-Hant-TW',
    });
    expect(
      updatePreferencesBodySchema.parse({ notificationPreferences: { emailEnabled: false } }),
    ).toEqual({ notificationPreferences: { emailEnabled: false } });
    expect(
      updatePreferencesBodySchema.parse({
        locale: 'fr',
        notificationPreferences: { emailEnabled: true },
      }),
    ).toEqual({ locale: 'fr', notificationPreferences: { emailEnabled: true } });
  });

  it('rejects invalid locales and non-boolean emailEnabled', () => {
    for (const locale of ['e', '123', 'en_US', 'en-', 'a'.repeat(17), '']) {
      expect(updatePreferencesBodySchema.safeParse({ locale }).success).toBe(false);
    }
    expect(updatePreferencesBodySchema.parse({ locale: ' en ' })).toEqual({ locale: 'en' });
    expect(
      updatePreferencesBodySchema.safeParse({ notificationPreferences: { emailEnabled: 'true' } })
        .success,
    ).toBe(false);
    expect(
      updatePreferencesBodySchema.safeParse({ notificationPreferences: { emailEnabled: 1 } })
        .success,
    ).toBe(false);
  });

  it('rejects unknown fields and Auth-owned fields at every level', () => {
    const forbidden: Array<Record<string, unknown>> = [
      { userId: '11111111-1111-4111-8111-111111111111' },
      { email: 'attacker@example.com' },
      { emailVerified: false },
      { accountStatus: 'ACTIVE' },
      { password: 'CorrectHorse1' },
      { token: 'token' },
      { notificationPreferences: { emailEnabled: true, smsEnabled: true } },
      { themes: 'dark' },
    ];

    for (const field of forbidden) {
      expect(updatePreferencesBodySchema.safeParse(field).success).toBe(false);
    }
  });
});
