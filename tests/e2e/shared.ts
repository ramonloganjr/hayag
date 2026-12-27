import type { Page } from '@playwright/test';

/** Accounts in the throwaway test database. The password protects nothing. */
export const PASSWORD = 'quiet-lantern-harbor-92';
export const STAFF = {
  super_admin: 'admin',
  research_admin: 'research',
  research_analyst: 'analyst',
  legal_reviewer: 'legal',
  data_verifier: 'verifier',
  editor: 'editor',
  contributor: 'contributor',
} as const;

/** These stay in the review queue, so no public page may mention them. */
export const HELD_CASE = 'nakatago-held-case';
export const HELD_PERSON = 'elena-nakatago';

export async function signIn(page: Page, who: string) {
  await page.goto('/signin');
  await page.getByLabel('Email').fill(`${who}@hayag.test`);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.locator('main').getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
}
