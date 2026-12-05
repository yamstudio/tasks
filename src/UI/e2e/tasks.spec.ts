import type { Page } from '@playwright/test';

import {
  addTask,
  createFolder,
  createList,
  expect,
  openLists,
  syncBadge,
  taskButton,
  test,
  unique,
} from './helpers';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // These tests are about the app as people use it: with the offline layer on. If the core failed to load, the app
  // quietly falls back to online-only and the tests would pass for the wrong reason.
  await expect(syncBadge(page)).not.toHaveAccessibleName(/Online only/);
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

test('a list can be filed under a folder, folded away, and survives its folder being deleted', async ({
  page,
}) => {
  const folder = unique('Household');
  const list = unique('Chores');
  await createFolder(page, folder);
  await createList(page, list);
  await addTask(page, 'Sweep the porch');

  await page.getByRole('button', { name: `More actions for list ${list}` }).click();
  await page.getByRole('menuitem', { name: 'Move to folder' }).click();
  await page.getByRole('menuitemradio', { name: folder }).click();
  await expect
    .poll(async () => {
      const lists = (await (await page.request.get('/api/lists')).json()) as {
        name: string;
        folderId: string | null;
      }[];
      const folders = (await (await page.request.get('/api/folders')).json()) as {
        id: string;
        name: string;
      }[];
      const id = folders.find((f) => f.name === folder)?.id;
      return id !== undefined && lists.find((l) => l.name === list)?.folderId === id;
    })
    .toBe(true); // stored on the server, not just on screen

  await page.reload();
  await openLists(page);
  const nav = page.getByRole('navigation', { name: 'Lists' });
  await expect(nav.getByRole('button', { name: list })).toBeVisible(); // shown inside its folder

  await nav.getByRole('button', { name: folder, exact: true }).click(); // fold the folder away
  await expect(nav.getByRole('button', { name: list })).toHaveCount(0);
  await nav.getByRole('button', { name: folder, exact: true }).click();
  await expect(nav.getByRole('button', { name: list })).toBeVisible();

  await page.getByRole('button', { name: `More actions for folder ${folder}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await nav.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(nav.getByRole('button', { name: folder, exact: true })).toHaveCount(0);
  await expect(nav.getByRole('button', { name: list })).toBeVisible(); // the list is kept, outside any folder
  await nav.getByRole('button', { name: list }).click();
  await expect(taskButton(page, 'Sweep the porch')).toBeVisible(); // and so is its task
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

/** Plays one finger: down at the first point, then along the rest, then up. Dispatched as touch events on the window. */
async function swipe(page: Page, ...points: [number, number][]) {
  await page.evaluate((path) => {
    const touchAt = ([x, y]: [number, number]) =>
      new Touch({ identifier: 1, target: document.body, clientX: x, clientY: y });
    const send = (type: string, at: [number, number] | null) =>
      window.dispatchEvent(
        new TouchEvent(type, {
          touches: at ? [touchAt(at)] : [],
          changedTouches: at ? [touchAt(at)] : [],
          bubbles: true,
        }),
      );
    send('touchstart', path[0]!);
    for (const point of path.slice(1)) send('touchmove', point);
    send('touchend', null);
  }, points);
}

test('@phone a swipe right from the left edge opens the lists drawer, and other touches do not', async ({
  page,
}) => {
  await createList(page, unique('Trip'));
  const menu = page.getByRole('button', { name: 'Lists', exact: true });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');

  await swipe(page, [200, 300], [260, 300], [340, 300]); // starts away from the edge
  await swipe(page, [10, 300], [14, 360], [20, 440], [90, 520]); // a vertical scroll at the edge
  await swipe(page, [10, 300], [30, 300]); // not far enough
  await expect(menu).toHaveAttribute('aria-expanded', 'false');

  await swipe(page, [10, 300], [50, 304], [120, 308]);
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('navigation', { name: 'Lists' })).toBeVisible();
});

test('@phone taps do not zoom or select: no double-tap zoom, no small fields, controls are not selectable', async ({
  page,
}) => {
  await createList(page, unique('Garden'));
  await addTask(page, 'Prune the roses');
  await taskButton(page, 'Prune the roses').click();
  await expect(page.getByRole('region', { name: 'Task details' })).toBeVisible();

  const facts = await page.evaluate(() => {
    const size = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
    const fields = [...document.querySelectorAll('input, textarea, select')].filter(
      (e) => (e as HTMLElement).offsetParent !== null,
    );
    const row = document.querySelector('.row button, .task button') ?? document.querySelector('main button');
    return {
      touchAction: getComputedStyle(document.body).touchAction,
      smallestField: Math.min(...fields.map(size)),
      fieldCount: fields.length,
      buttonSelect: row ? getComputedStyle(row).userSelect : 'no button found',
      notesSelect: getComputedStyle(document.querySelector('textarea')!).userSelect,
    };
  });

  expect(facts.fieldCount).toBeGreaterThan(3); // the details panel, the add-task box and the search box
  expect(facts.touchAction).toBe('manipulation');
  expect(facts.smallestField).toBeGreaterThanOrEqual(16); // iOS zooms into anything smaller
  expect(facts.buttonSelect).toBe('none');
  expect(facts.notesSelect).toBe('text'); // notes can still be selected and copied
});

test('folders start folded, except the one holding the open list, and the "more" menus work from the keyboard', async ({
  page,
}) => {
  const folder = unique('Archive');
  const inside = unique('Old');
  const outside = unique('Current');
  await createFolder(page, folder);
  await createList(page, inside);
  await page.getByRole('button', { name: `More actions for list ${inside}` }).click();
  await page.getByRole('menuitem', { name: 'Move to folder' }).click();
  await page.getByRole('menuitemradio', { name: folder }).click();
  await createList(page, outside); // the open list is now one outside the folder

  await page.reload();
  await openLists(page);
  const nav = page.getByRole('navigation', { name: 'Lists' });
  await expect(nav.getByRole('button', { name: folder, exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(nav.getByRole('button', { name: inside })).toHaveCount(0); // folded away by default
  await nav.getByRole('button', { name: folder, exact: true }).click();
  await expect(nav.getByRole('button', { name: inside })).toBeVisible();
  await nav.getByRole('button', { name: inside }).click(); // opening a list inside keeps its folder open
  await openLists(page);
  await expect(nav.getByRole('button', { name: folder, exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );

  // The menu: Escape closes it and hands focus back; arrows move between items; Rename edits in place.
  const more = page.getByRole('button', { name: `More actions for list ${inside}` });
  await more.click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Move to folder' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(more).toBeFocused();

  const renamed = unique('Renamed');
  await more.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('List name', { exact: true }).fill(renamed);
  await page.getByLabel('List name', { exact: true }).press('Enter');
  await expect(page.getByRole('heading', { name: renamed, level: 2 })).toBeVisible();
});

test('@phone the folder menu opens inside the screen from the drawer', async ({ page }) => {
  const folder = unique('Trips');
  await createFolder(page, folder);
  await page.getByRole('button', { name: `More actions for folder ${folder}` }).click();

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  const box = await menu.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width); // not cut off by the screen edge
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await expect(page.getByLabel('Folder name', { exact: true })).toBeFocused(); // and Rename goes straight to editing
});

test('folders and lists can be put in any order, and the order survives a reload', async ({ page }) => {
  const firstFolder = unique('Folder');
  const secondFolder = unique('Folder');
  const firstList = unique('Zulu a'); // by name these come last and in this order, so the second can move to the top
  const secondList = unique('Zulu b');
  await createFolder(page, firstFolder);
  await createFolder(page, secondFolder);
  await createList(page, firstList);
  await createList(page, secondList); // open

  const nav = page.getByRole('navigation', { name: 'Lists' });
  const position = async (name: string) => {
    await openLists(page);
    const labels = await nav.getByRole('button').allInnerTexts();
    return labels.findIndex((label) => label.trim() === name);
  };
  // Never ordered by hand: by name, so the first of two folders created in either order is the one named first.
  const [earlier, later] = [firstFolder, secondFolder].sort();
  expect(await position(earlier!)).toBeLessThan(await position(later!));

  await page.getByRole('button', { name: `More actions for folder ${later}` }).click();
  await page.getByRole('menuitem', { name: 'Reorder' }).click();
  await page.getByRole('menuitem', { name: 'To the top' }).click();
  await expect.poll(() => position(later!)).toBeLessThan(await position(earlier!));

  await page.getByRole('button', { name: `More actions for list ${secondList}` }).click();
  await page.getByRole('menuitem', { name: 'Reorder' }).click();
  await page.getByRole('menuitem', { name: 'To the top' }).click();
  await expect.poll(async () => (await position(secondList)) < (await position(firstList))).toBe(true);

  await page.reload();
  expect(await position(later!)).toBeLessThan(await position(earlier!));
  expect(await position(secondList)).toBeLessThan(await position(firstList));
});
