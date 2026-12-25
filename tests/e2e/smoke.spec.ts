import { expect, test } from '@playwright/test';

test.describe('Krikbuzz Live E2E Verification', () => {
  test('landing page loads live matches with zero horizontal overflow', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('Krikbuzz Live').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /Open Live Match Centre/i })).toBeVisible();
    await expect(page.getByText(/India vs Australia/i).first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    expect(errors).toEqual([]);
  });

  test('match centre connects over WS, renders scoreboard, and handles Ask AI refusal', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/matches/demo');
    await expect(page.getByLabel('Live scoreboard')).toBeVisible();
    await expect(page.getByText(/SEQ #\d+/)).toBeVisible();

    // Wait for WS connection to settle into Live or Catching up
    await expect(page.getByText(/Live|Catching up/i).first()).toBeVisible({ timeout: 8000 });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);

    // On mobile viewport, switch to Ask AI tab
    const askTab = page.getByRole('tab', { name: 'Ask AI' });
    if (await askTab.isVisible()) {
      await askTab.click();
    }

    await page.getByLabel('Ask a question about the match').fill('Who will win this match?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByText('Out of scope (refused)')).toBeVisible({ timeout: 8000 });

    expect(errors).toEqual([]);
  });

  test('login/signup toggle and admin RBAC gate render cleanly', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Create account' })).toBeVisible();
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByLabel('Display name')).toBeVisible();

    await page.goto('/admin');
    await expect(page.getByText('Admin access required')).toBeVisible();
  });

  test('honors prefers-reduced-motion with SVG fallback', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/matches/demo');
    await expect(page.getByLabel('Live scoreboard')).toBeVisible();
    // SVG pitch fallback renders directly when reduced motion is enabled
    await expect(page.locator('svg ellipse').first()).toBeVisible();
  });

  test('serves installable PWA manifest and service worker', async ({ request }) => {
    const manifestRes = await request.get('/manifest.json');
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.name).toBe('Krikbuzz Live');
    expect(manifest.display).toBe('standalone');

    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    expect(await swRes.text()).toContain('krikbuzz-shell-v1');
  });
});
