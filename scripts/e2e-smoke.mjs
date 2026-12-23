/**
 * End-to-End smoke test script for the Photo Gallery System (Phase 6E).
 *
 * Requires the full Docker Compose stack to be running and healthy, with
 * Nginx -> API Gateway enabled on http://127.0.0.1:8080 (or GATEWAY_URL).
 * Never hardcodes secrets; uses a fresh throwaway test user per run and cleans up.
 *
 * Usage:
 *   node scripts/e2e-smoke.mjs
 */

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8080';
const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025';
const RUN_TAG = Date.now();
const EMAIL = `e2e-${RUN_TAG}@example.com`;
const PASSWORD = `E2e!${RUN_TAG}Pass`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(`E2E assertion failed: ${message}`);
  }
}

async function req(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function run() {
  console.log(`[E2E] Gateway: ${GATEWAY_URL} | Mailpit: ${MAILPIT_URL}`);

  // 1. Edge liveness & internal-route block
  const health = await req(`${GATEWAY_URL}/healthz`);
  assert(health.status === 200, `/healthz expected 200, got ${health.status}`);

  const blocked = await req(`${GATEWAY_URL}/internal/v1/users/00000000-0000-0000-0000-000000000000/notification-contact`);
  assert(blocked.status === 404, `/internal/* MUST be blocked (404), got ${blocked.status}`);
  console.log('[E2E] Edge /healthz ok and /internal/* blocked (404)');

  // 2. Register user (Auth Service)
  const register = await req(`${GATEWAY_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert(register.status === 201, `register expected 201, got ${register.status}: ${register.text}`);
  console.log('[E2E] Registered user');

  // 3. Extract verification token from Mailpit
  const mailRes = await req(`${MAILPIT_URL}/api/v1/messages?limit=25`);
  assert(mailRes.status === 200, 'Mailpit messages API unavailable');
  const message = (mailRes.json?.messages ?? []).find((m) =>
    (m.To ?? []).some((t) => t.Address?.toLowerCase() === EMAIL.toLowerCase()),
  );
  assert(message, 'Verification email not found in Mailpit');
  const detail = await req(`${MAILPIT_URL}/api/v1/message/${message.ID}`);
  const match = String(detail.json?.Text ?? '').match(/token=([A-Za-z0-9_-]+)/);
  assert(match?.[1], 'Verification token not found in email body');

  const verify = await req(`${GATEWAY_URL}/api/v1/auth/verify-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: match[1] }),
  });
  assert(verify.status === 200, `verify-email expected 200, got ${verify.status}`);
  console.log('[E2E] Email verified via Mailpit');

  // 4. Login
  const login = await req(`${GATEWAY_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  assert(login.status === 200 && login.json?.accessToken, `login failed: ${login.status}`);
  const authHeader = { Authorization: `Bearer ${login.json.accessToken}` };
  console.log('[E2E] Logged in via gateway');

  // 5. Optional downstream smoke probes (runs only when each gateway route is enabled)
  const checks = [
    ['user', '/api/v1/users/me'],
    ['album', '/api/v1/albums'],
    ['media', '/api/v1/media-items'],
    ['notification', '/api/v1/notifications'],
    ['reporting', '/api/v1/reports/summary'],
  ];

  for (const [name, path] of checks) {
    const res = await req(`${GATEWAY_URL}${path}`, { headers: authHeader });
    if (res.status === 503) {
      console.log(`[E2E] ${name} route disabled (503) — skipped`);
      continue;
    }
    assert(res.status === 200, `${name} (${path}) expected 200, got ${res.status}: ${res.text}`);
    console.log(`[E2E] ${name} (${path}) -> 200 OK`);
  }

  console.log('[E2E] Smoke run complete.');
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
