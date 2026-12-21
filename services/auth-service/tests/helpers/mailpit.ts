/**
 * Mailpit HTTP API helpers for asserting real SMTP delivery in integration tests.
 * Mailpit's UI/API is published on 127.0.0.1:8025 in local infrastructure.
 */

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';

interface MailpitMessageSummary {
  ID: string;
  Subject: string;
  To?: Array<{ Address: string }>;
}

export interface MailpitMessageDetail {
  ID: string;
  Subject: string;
  Text: string;
  HTML: string;
  To?: Array<{ Address: string }>;
}

/** Delete every captured message so each test starts with an empty inbox. */
export async function clearMailpit(): Promise<void> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: 'DELETE' });
  if (!response.ok) {
    throw new Error(`Failed to clear Mailpit messages: HTTP ${response.status}`);
  }
}

/**
 * Poll Mailpit until a message addressed to `address` arrives, returning its
 * full detail (including the plain-text body that carries the token link).
 */
export async function waitForEmailTo(
  address: string,
  timeoutMs = 8_000,
): Promise<MailpitMessageDetail> {
  const normalizedAddress = address.trim().toLowerCase();
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const listResponse = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=100`);
    if (listResponse.ok) {
      const data = (await listResponse.json()) as { messages?: MailpitMessageSummary[] };
      const match = (data.messages ?? []).find((message) =>
        (message.To ?? []).some((to) => to.Address.trim().toLowerCase() === normalizedAddress),
      );

      if (match) {
        const detailResponse = await fetch(`${MAILPIT_URL}/api/v1/message/${match.ID}`);
        if (detailResponse.ok) {
          return (await detailResponse.json()) as MailpitMessageDetail;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Timed out waiting for a Mailpit message to ${address}`);
}

/** Extract the opaque token from an email link (`...?token=<token>`). */
export function extractTokenFromEmail(message: MailpitMessageDetail): string {
  const match = /[?&]token=([A-Za-z0-9_-]+)/.exec(message.Text);
  if (!match?.[1]) {
    throw new Error(`No token found in email "${message.Subject}"`);
  }
  return decodeURIComponent(match[1]);
}

/** Current number of messages captured by Mailpit (for negative assertions). */
export async function countMailpitMessages(): Promise<number> {
  const response = await fetch(`${MAILPIT_URL}/api/v1/messages?limit=1`);
  if (!response.ok) {
    throw new Error(`Failed to query Mailpit messages: HTTP ${response.status}`);
  }
  const data = (await response.json()) as { total?: number };
  return data.total ?? 0;
}
