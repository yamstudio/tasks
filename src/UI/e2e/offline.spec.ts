import {
  addTask,
  createList,
  expect,
  nudgeSync,
  openLists,
  syncBadge,
  taskButton,
  test,
  unique,
} from './helpers';

// These tests drive the offline layer in a real browser: the WebAssembly core, IndexedDB, the service worker and the
// sync against the real API. They need the core copied next to the app (`npm run wasm`).

/** Waits for the service worker to be installed and in control, so a reload with no network is served from its cache. */
async function installed(page: import('@playwright/test').Page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('edits made with no network survive a reload and reach the server when the network returns', async ({
  page,
  context,
  request,
}) => {
  const list = unique('Errands');
  const stamps = unique('Buy stamps'); // titles are unique per run: the scratch database keeps earlier runs' tasks
  const parcel = unique('Post the parcel');
  await createList(page, list);
  await addTask(page, stamps);
  await expect(syncBadge(page)).toHaveAccessibleName(/Synced/);
  await installed(page);

  await context.setOffline(true);
  await addTask(page, parcel); // written locally, at once
  await page.getByRole('checkbox', { name: `Mark “${stamps}” as done` }).click();
  await expect(syncBadge(page)).toHaveAccessibleName(/waiting/); // and the app says it has not synced

  await page.reload(); // the shell comes from the service worker, the data from IndexedDB
  await expect(page.getByRole('heading', { name: list, level: 2 })).toBeVisible();
  await expect(taskButton(page, parcel)).toBeVisible();
  await expect(taskButton(page, stamps)).toHaveCount(0);
  await expect(syncBadge(page)).toHaveAccessibleName(/waiting/);

  await context.setOffline(false);
  await nudgeSync(page);
  await expect(syncBadge(page)).toHaveAccessibleName(/Synced/, { timeout: 20_000 });
  await expect
    .poll(async () => {
      const found = await request.get('/api/tasks', {
        params: { q: parcel, includeCompleted: 'true' },
      });
      return ((await found.json()) as { items: { title: string }[] }).items.map((t) => t.title);
    })
    .toEqual([parcel]);
  const done = await request.get('/api/tasks', { params: { q: stamps, completedOnly: 'true' } });
  expect(((await done.json()) as { items: unknown[] }).items).toHaveLength(1); // the completion went through too
});

test('a change made on one device appears on another', async ({ browser }) => {
  const list = unique('Shared');
  const plants = unique('Water the plants');
  const phone = await (await browser.newContext()).newPage();
  const desktop = await (await browser.newContext()).newPage();
  await phone.goto('/');
  await desktop.goto('/');

  await createList(phone, list);
  await addTask(phone, plants);
  await expect(syncBadge(phone)).toHaveAccessibleName(/Synced/);

  await nudgeSync(desktop);
  await openLists(desktop);
  await desktop.getByRole('button', { name: list }).click();
  await expect(taskButton(desktop, plants)).toBeVisible();

  await desktop.getByRole('checkbox', { name: `Mark “${plants}” as done` }).click();
  await expect(syncBadge(desktop)).toHaveAccessibleName(/Synced/);
  await nudgeSync(phone);
  await expect(taskButton(phone, plants)).toHaveCount(0); // finished on the other device
});

test('the diagnostics page reports a working offline layer', async ({ page }) => {
  await page.goto('/#/diagnostics');

  await expect(page.getByRole('heading', { name: 'Diagnostics' })).toBeVisible();
  await expect(page.getByText('Offline editing on')).toBeVisible();
  await expect(page.getByText(/passed: create, newer-wins/)).toBeVisible();
  await expect(page.getByText(/^\d+ ms$/)).toBeVisible(); // the core's start-up time
});

test('without the WebAssembly core the app still works online and says it is not keeping changes offline', async ({
  page,
  request,
}) => {
  await page.route('**/core/**', (route) => route.abort());
  await page.goto('/');
  await expect(syncBadge(page)).toHaveAccessibleName(/Online only/);

  const list = unique('Fallback');
  const saved = unique('Still saved');
  await createList(page, list);
  await addTask(page, saved);
  await expect
    .poll(async () => {
      const found = await request.get('/api/tasks', { params: { q: saved } });
      return ((await found.json()) as { items: unknown[] }).items.length;
    })
    .toBe(1);
});

test('a second window of the same app does not start a second offline engine', async ({ page, context }) => {
  await expect(syncBadge(page)).not.toHaveAccessibleName(/Online only/); // the first window owns the offline layer

  const second = await context.newPage();
  await second.goto('/#/diagnostics');

  await expect(syncBadge(second)).toHaveAccessibleName(/Online only/);
  await expect(second.getByText(/open in another window/)).toBeVisible();
  await expect(syncBadge(page)).not.toHaveAccessibleName(/Online only/); // and the first is unaffected
});
