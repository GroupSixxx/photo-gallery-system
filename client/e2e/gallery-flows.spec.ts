import { expect, test } from '@playwright/test';

const E2E_EMAIL = process.env.E2E_USER_EMAIL ?? '';
const E2E_PASSWORD = process.env.E2E_USER_PASSWORD ?? '';

test.describe('Gallery end-to-end flows', () => {
  test('unauthenticated visitor sees login screen on protected routes', async ({ page }) => {
    await page.goto('/gallery');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });

  test('authenticated user can navigate gallery, albums, shared, and reports', async ({ page }) => {
    test.skip(
      !E2E_EMAIL || !E2E_PASSWORD,
      'Set E2E_USER_EMAIL and E2E_USER_PASSWORD against a running Docker Compose stack.',
    );

    await page.goto('/login');
    await page.getByLabel(/^email/i).fill(E2E_EMAIL);
    await page.getByLabel(/^password/i).fill(E2E_PASSWORD);
    await page.getByRole('button', { name: /sign in/i }).click();

    await expect(page).toHaveURL(/\/gallery/);
    await expect(page.getByRole('heading', { name: 'Gallery', exact: true })).toBeVisible();

    await page.goto('/albums');
    await expect(page.getByRole('heading', { name: 'Albums', exact: true })).toBeVisible();

    const albumTitle = `E2E Album ${Date.now()}`;
    await page.getByRole('button', { name: /new album/i }).click();
    await page.getByLabel(/title/i).fill(albumTitle);
    await page.getByRole('button', { name: /create album/i }).click();
    await expect(page.getByText(albumTitle)).toBeVisible();

    await page.getByText(albumTitle).click();
    await expect(page.getByRole('heading', { name: albumTitle })).toBeVisible();

    await page.getByLabel(/add a comment/i).fill('Playwright E2E comment');
    await page.getByRole('button', { name: /post comment/i }).click();
    await expect(page.getByText('Playwright E2E comment')).toBeVisible();

    await page.getByRole('button', { name: /share/i }).click();
    await page.getByRole('button', { name: /create share/i }).click();
    const shareUrl = await page.getByLabel(/public share url/i).inputValue();
    expect(shareUrl).toContain('/share/');

    await page.goto(shareUrl);
    await expect(page.getByRole('heading', { name: albumTitle, exact: true })).toBeVisible();
    await expect(page.getByText(/this shared album is empty/i)).toBeVisible();

    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
  });
});
