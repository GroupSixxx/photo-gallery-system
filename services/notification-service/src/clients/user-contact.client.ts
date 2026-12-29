import { config } from '../config';

export interface NotificationContact {
  userId: string;
  displayName: string;
  locale: string;
  contactEmail: string;
  emailEnabled: boolean;
}

export interface UserContactClient {
  getContact(userId: string, correlationId?: string): Promise<NotificationContact | null>;
}

/**
 * System-initiated lookup client for `user-service` notification contact (D-12 / D-16).
 * Returns `null` if USER_SERVICE_URL is unconfigured or the user is not found.
 * Throws on transient HTTP/network failures so the consumer retries safely.
 */
export const userContactClient: UserContactClient = {
  async getContact(userId: string, correlationId?: string): Promise<NotificationContact | null> {
    if (!config.USER_SERVICE_URL || !config.INTERNAL_SERVICE_TOKEN) {
      return null;
    }

    const url = new URL(
      `/internal/v1/users/${encodeURIComponent(userId)}/notification-contact`,
      config.USER_SERVICE_URL,
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.INTERNAL_HTTP_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${config.INTERNAL_SERVICE_TOKEN}`,
          ...(correlationId ? { 'X-Request-Id': correlationId } : {}),
        },
        signal: controller.signal,
      });

      if (response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`User contact lookup failed with HTTP ${response.status}`);
      }

      const body = (await response.json()) as {
        data?: {
          userId?: string;
          displayName?: string;
          locale?: string;
          contactEmail?: string;
          notificationPreferences?: { emailEnabled?: boolean };
        };
      };

      const data = body.data;
      if (!data?.contactEmail || !data.userId) {
        return null;
      }

      return {
        userId: data.userId,
        displayName: data.displayName ?? 'there',
        locale: data.locale ?? 'en',
        contactEmail: data.contactEmail,
        emailEnabled: data.notificationPreferences?.emailEnabled !== false,
      };
    } finally {
      clearTimeout(timer);
    }
  },
};
