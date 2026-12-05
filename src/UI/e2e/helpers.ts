import { expect, test as base, type Page } from '@playwright/test';

export { expect };

// Every test also fails if any API call it triggers is answered with an error: the happy paths must not hide failures
// behind an error banner that nobody looks at.
export const test = base.extend<{ apiErrors: string[] }>({
  apiErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('response', (response) => {
        if (response.url().includes('/api/') && response.status() >= 400) {
          errors.push(
            `${response.request().method()} ${new URL(response.url()).pathname} -> ${response.status()}`,
          );
        }
      });
      await use(errors);
      expect(errors, 'API calls that were refused').toEqual([]);
    },
    { auto: true },
  ],
});

// Every test makes its own uniquely named lists, so tests do not depend on each other or on an empty database.
// All names are invented.
export const unique = (label: string) => `${label} ${Math.random().toString(36).slice(2, 7)}`;

export async function openLists(page: Page) {
  const menu = page.getByRole('button', { name: 'Lists', exact: true });
  // Phone: the lists live in a drawer. If it is already open it covers the button, so leave it be.
  if ((await menu.isVisible()) && (await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
}

export async function createList(page: Page, name: string) {
  await openLists(page);
  await page.getByLabel('New list name').fill(name);
  await page.getByLabel('New list name').press('Enter');
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
}

export async function createFolder(page: Page, name: string) {
  await openLists(page);
  await page.getByLabel('New folder name').fill(name);
  await page.getByLabel('New folder name').press('Enter');
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
}

/** The row's main button; anchored at the start so the star button, which also names the task, does not match. */
export const taskButton = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });

export async function addTask(page: Page, title: string) {
  await page.getByLabel('New task title').fill(title);
  await page.getByLabel('New task title').press('Enter');
  await expect(taskButton(page, title)).toBeVisible();
}

/** The sync indicator in the sidebar; its accessible name is the status text. */
export const syncBadge = (page: Page) => page.getByRole('link', { name: /Open diagnostics/ });

/** Tells the app the network is back (or that it is in view again), so it syncs at once instead of at the next tick. */
export const nudgeSync = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));
