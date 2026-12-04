import { expect, test as base, type Page } from '@playwright/test';

// Every test also fails if any API call it triggers is answered with an error: the happy paths must not hide failures
// behind an error banner that nobody looks at.
const test = base.extend<{ apiErrors: string[] }>({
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
const unique = (label: string) => `${label} ${Math.random().toString(36).slice(2, 7)}`;

async function openLists(page: Page) {
  const menu = page.getByRole('button', { name: 'Lists', exact: true });
  if (await menu.isVisible()) await menu.click(); // phone: the lists live in a drawer
}

async function createList(page: Page, name: string) {
  await openLists(page);
  await page.getByLabel('New list name').fill(name);
  await page.getByLabel('New list name').press('Enter');
  await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
}

/** The row's main button; anchored at the start so the star button, which also names the task, does not match. */
const taskButton = (page: Page, title: string) =>
  page.getByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });

async function addTask(page: Page, title: string) {
  await page.getByLabel('New task title').fill(title);
  await page.getByLabel('New task title').press('Enter');
  await expect(taskButton(page, title)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('add a task, complete it, find it under Completed, and keep the place after a reload', async ({
  page,
}) => {
  const list = unique('Errands');
  await createList(page, list);
  await addTask(page, 'Buy stamps');
  await addTask(page, 'Post the parcel');

  await page.getByRole('checkbox', { name: 'Mark “Buy stamps” as done' }).click();
  await expect(taskButton(page, 'Buy stamps')).toHaveCount(0); // gone from the open tasks at once
  await expect(taskButton(page, 'Post the parcel')).toBeVisible();

  await page.getByRole('button', { name: 'Completed' }).click();
  await expect(taskButton(page, 'Buy stamps')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: list, level: 2 })).toBeVisible(); // the address remembers the list
  await expect(taskButton(page, 'Post the parcel')).toBeVisible();
  await expect(taskButton(page, 'Buy stamps')).toHaveCount(0); // completed tasks stay folded until asked for
  await page.getByRole('button', { name: 'Completed' }).click();
  await expect(taskButton(page, 'Buy stamps')).toBeVisible();
});

test('details, steps, due date, notes and star are saved', async ({ page }) => {
  await createList(page, unique('Home'));
  await addTask(page, 'Water the plants');
  await taskButton(page, 'Water the plants').click();

  const details = page.getByRole('region', { name: 'Task details' });
  await details.getByLabel('Notes').fill('Fern first');
  await details.getByLabel('Notes').blur();
  await details.getByLabel('Due', { exact: true }).fill('2027-03-09');
  await details.getByRole('button', { name: 'Star' }).click();
  await details.getByLabel('New step title').fill('Fill the can');
  await details.getByLabel('New step title').press('Enter');
  await expect(details.getByText('Fill the can')).toBeVisible();

  // Edits are sent as they are made; reloading while one is in flight would abort it. Wait until they are stored.
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/tasks?q=Water the plants');
      const { items } = (await response.json()) as {
        items: { notes: string | null; dueDate: string | null; starred: boolean }[];
      };
      return items[0]
        ? { notes: items[0].notes, dueDate: items[0].dueDate, starred: items[0].starred }
        : null;
    })
    .toEqual({ notes: 'Fern first', dueDate: '2027-03-09', starred: true });

  await page.reload();
  await taskButton(page, 'Water the plants').click();
  await expect(details.getByLabel('Notes')).toHaveValue('Fern first');
  await expect(details.getByLabel('Due', { exact: true })).toHaveValue('2027-03-09');
  await expect(details.getByRole('button', { name: 'Remove star' })).toBeVisible();
  await expect(details.getByText('Fill the can')).toBeVisible();
});

test('search finds tasks in every list, including completed ones', async ({ page }) => {
  const word = unique('lanternfish').replace(' ', '');
  await createList(page, unique('Aquarium'));
  await addTask(page, `Feed the ${word}`);
  await createList(page, unique('Shopping'));
  await addTask(page, `Buy a book about ${word}`);
  await page.getByRole('checkbox', { name: new RegExp(`Mark “Buy a book about ${word}” as done`) }).click();
  await page.getByLabel('Search all tasks').fill(word);

  await expect(page.getByRole('heading', { name: 'Search', level: 2 })).toBeVisible();
  await expect(taskButton(page, `Feed the ${word}`)).toBeVisible();
  await expect(taskButton(page, `Buy a book about ${word}`)).toBeVisible();
});

test('deleting a task asks first and removes it for good', async ({ page }) => {
  await createList(page, unique('Clutter'));
  await addTask(page, 'Old receipts');
  await taskButton(page, 'Old receipts').click();

  const details = page.getByRole('region', { name: 'Task details' });
  await details.getByRole('button', { name: 'Delete task' }).click();
  await details.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(taskButton(page, 'Old receipts')).toHaveCount(0);
  await expect
    .poll(async () => {
      const response = await page.request.get('/api/tasks?includeCompleted=true&q=Old receipts');
      return ((await response.json()) as { items: unknown[] }).items.length;
    })
    .toBe(0); // gone on the server, not just on screen

  await page.reload();
  await expect(taskButton(page, 'Old receipts')).toHaveCount(0);
});

test('@phone lists open in a drawer and the details cover the screen', async ({ page }) => {
  await createList(page, unique('Trip'));
  await addTask(page, 'Pack the charger');

  await taskButton(page, 'Pack the charger').click();
  const details = page.getByRole('region', { name: 'Task details' });
  await expect(details).toBeVisible();
  const box = await details.boundingBox();
  expect(box?.x).toBe(0);
  expect(box?.width).toBe(page.viewportSize()?.width); // the details fill the screen
  await details.getByRole('button', { name: 'Close details' }).click();
  await expect(details).toBeHidden();
  await expect(taskButton(page, 'Pack the charger')).toBeVisible();
});
