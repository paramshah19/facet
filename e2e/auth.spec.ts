import { expect, test } from '@playwright/test';
import { PASSWORD, apiCreateFile, apiSignup, signup, uniqueEmail } from './helpers';

test.describe('auth', () => {
  test('signup lands on the dashboard, logout, then login', async ({ page }) => {
    const email = await signup(page);
    await expect(page).toHaveURL(/\/($|\?|team|drafts|recent)/);
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    // log out through the account menu
    await page.getByRole('button', { name: /Test User|Account/ }).first().click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  });

  test('wrong password is rejected with an alert', async ({ page }) => {
    await page.goto('/login');
    const { email } = await apiSignup(page);
    await page.request.post('/api/auth/logout', { data: {} });
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('not the password');
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('alert')).toContainText(/don.t match/);
  });

  test('duplicate email and short password show field errors', async ({ page }) => {
    await page.goto('/login');
    const { email } = await apiSignup(page);
    await page.request.post('/api/auth/logout', { data: {} });
    await page.goto('/signup');
    await page.getByLabel('Name').fill('Dup');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/at least 8/i).first()).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText(/already exists/)).toBeVisible();
  });

  test('?next= redirects after login to the requested file', async ({ page }) => {
    await page.goto('/login');
    const { email } = await apiSignup(page);
    const file = await apiCreateFile(page, 'Next target');
    await page.request.post('/api/auth/logout', { data: {} });

    // visiting a protected route while signed out bounces to login with next
    await page.goto(`/file/${file.id}`);
    await expect(page).toHaveURL(/\/login\?next=/);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page).toHaveURL(new RegExp(`/file/${file.id}`));
    await expect(page.locator('canvas').first()).toBeVisible();
  });

  test('?next= ignores off-site URLs', async ({ page }) => {
    const email = uniqueEmail();
    await page.goto('/login');
    await page.request.post('/api/auth/signup', { data: { name: 'N', email, password: PASSWORD } });
    await page.request.post('/api/auth/logout', { data: {} });
    await page.goto(`/login?next=${encodeURIComponent('https://evil.example/x')}`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(new URL(page.url()).origin).toBe(new URL(test.info().project.use.baseURL ?? page.url()).origin);
  });
});
