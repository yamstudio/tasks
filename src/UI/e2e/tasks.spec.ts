import type { Locator, Page } from '@playwright/test';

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

async function dragIntoNewOrder(page: Page, pointer: 'mouse' | 'touch' = 'mouse') {
  const folders = [unique('Folder a'), unique('Folder b')];
  const lists = [unique('Zulu a'), unique('Zulu b'), unique('Zulu c')]; // by name these come last, in this order
  for (const name of folders) await createFolder(page, name);
  for (const name of lists) await createList(page, name);
  await openLists(page);
  const nav = page.getByRole('navigation', { name: 'Lists' });

  const order = async () => (await nav.getByRole('button').allInnerTexts()).map((t) => t.trim());
  const indexOf = async (name: string) => (await order()).indexOf(name);

  /** Presses on a grip, drags to the edge of the target row and lets go, like a finger or a mouse would. */
  async function drag(grip: Locator, target: Locator, edge: 'above' | 'below') {
    await grip.hover(); // waits until the drawer has finished sliding in, so the positions below are the real ones
    const from = (await grip.boundingBox())!;
    const to = (await target.boundingBox())!;
    const x = from.x + from.width / 2;
    const startY = from.y + from.height / 2;
    const endY = edge === 'above' ? to.y + 3 : to.y + to.height - 3;
    const path = [...Array(8)].map((_, i) => startY + ((endY - startY) * (i + 1)) / 8);
    if (pointer === 'mouse') {
      await page.mouse.move(x, startY);
      await page.mouse.down();
      for (const y of path) await page.mouse.move(x, y);
      await page.mouse.up();
      return;
    }
    // A real touch: with the grip's `touch-action: none` the browser keeps sending the drag to the page instead of
    // starting to scroll the drawer.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: startY }] });
    for (const y of path)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  const listRow = (name: string) =>
    nav.locator('li', { has: page.getByRole('button', { name, exact: true }) });
  const folderRow = (name: string) =>
    nav.locator('.folder', { has: page.getByRole('button', { name, exact: true }) });

  // The last list goes to the top of the loose lists.
  await drag(listRow(lists[2]!).locator('[data-list-grip]'), listRow(lists[0]!), 'above');
  await expect.poll(async () => (await indexOf(lists[2]!)) < (await indexOf(lists[0]!))).toBe(true);
  expect(await indexOf(lists[0]!)).toBeLessThan(await indexOf(lists[1]!)); // the others keep their order

  // The second folder goes above the first.
  const [first, second] = [folders[0]!, folders[1]!].sort();
  await drag(folderRow(second!).locator('[data-folder-grip]'), folderRow(first!), 'above');
  await expect.poll(async () => (await indexOf(second!)) < (await indexOf(first!))).toBe(true);

  if (pointer === 'mouse') {
    // Letting go where it started changes nothing, and neither does Escape mid-drag.
    const before = await order();
    await listRow(lists[1]!).locator('[data-list-grip]').hover();
    const grip = (await listRow(lists[1]!).locator('[data-list-grip]').boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, grip.y - 60, { steps: 5 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(await order()).toEqual(before);
  }

  await page.reload();
  await openLists(page);
  expect(await indexOf(lists[2]!)).toBeLessThan(await indexOf(lists[0]!));
  expect(await indexOf(second!)).toBeLessThan(await indexOf(first!));
}

test('lists and folders can be dragged into a new order, and it survives a reload', ({ page }) =>
  dragIntoNewOrder(page));

test('@phone lists and folders can be dragged in the drawer', ({ page }) => dragIntoNewOrder(page));

test('@phone lists and folders can be dragged by touch without scrolling the drawer', ({ page }) =>
  dragIntoNewOrder(page, 'touch'));

test('@phone dragging to the bottom or top edge of a long drawer scrolls it and drops there', async ({
  page,
}) => {
  const tag = unique('Scroll');
  const names = [...Array(30)].map((_, i) => `${tag} ${String(i).padStart(2, '0')}`);
  for (const name of names) await createList(page, name);
  await openLists(page);
  const nav = page.getByRole('navigation', { name: 'Lists' });
  const order = async () =>
    (await nav.getByRole('button').allInnerTexts()).map((t) => t.trim()).filter((t) => t.startsWith(tag));
  const listRow = (name: string) =>
    nav.locator('li', { has: page.getByRole('button', { name, exact: true }) });
  const viewportHeight = page.viewportSize()!.height;

  /** Presses on a list's grip, holds the pointer at `edgeY` long enough for the drawer to scroll, and lets go. */
  async function dragToEdge(name: string, edgeY: number) {
    const grip = listRow(name).locator('[data-list-grip]');
    await grip.scrollIntoViewIfNeeded();
    await grip.hover();
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, edgeY, { steps: 10 });
    await page.waitForTimeout(2500);
    await page.mouse.up();
  }

  await dragToEdge(names[0]!, viewportHeight - 20);
  await expect.poll(async () => (await order()).indexOf(names[0]!)).toBeGreaterThan(20);
  const last = (await order()).at(-1)!;
  await dragToEdge(last, 20);
  await expect.poll(async () => (await order()).indexOf(last)).toBeLessThan(5);
});

test('two folders with the same name both show up in the "Move to folder" menu', async ({ page }) => {
  const name = unique('Twin');
  const list = unique('Loose');
  await createList(page, list);
  await openLists(page);
  for (let i = 0; i < 2; i++) {
    await page.getByLabel('New folder name').fill(name);
    await page.getByLabel('New folder name').press('Enter');
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(i + 1);
  }

  await page.getByRole('button', { name: `More actions for list ${list}` }).click();
  await page.getByRole('menuitem', { name: 'Move to folder' }).click();

  await expect(page.getByRole('menuitemradio', { name })).toHaveCount(2);
});

test('@phone the closed drawer cannot be tabbed into; the open one covers the page, takes focus, and Escape closes it', async ({
  page,
}) => {
  await page.goto('/');
  const sidebar = page.locator('aside.sidebar');
  const menu = page.getByRole('button', { name: 'Lists', exact: true });
  await expect(sidebar).toHaveAttribute('inert', '');

  await menu.click();
  await expect(sidebar).not.toHaveAttribute('inert', '');
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('aside.sidebar'))).toBe(true);

  await page.keyboard.press('Escape');
  await expect(sidebar).toHaveAttribute('inert', '');
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(menu).toBeFocused();
});

test('@phone the task details are a modal dialog: focus goes in, the page behind is inert, Escape returns to the task', async ({
  page,
}) => {
  const list = unique('Dialog');
  const title = unique('Water the plants');
  await createList(page, list);
  await addTask(page, title);
  const row = taskButton(page, title);
  await row.focus();
  await row.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Task details' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect(page.getByRole('button', { name: 'Close details' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('on a wide screen the lists are not made inert and the details are not a modal dialog', async ({
  page,
}) => {
  const title = unique('Water the plants');
  await createList(page, unique('Wide'));
  await addTask(page, title);
  await taskButton(page, title).click();

  await expect(page.locator('aside.sidebar')).not.toHaveAttribute('inert', '');
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a search says how many tasks it found to screen readers', async ({ page }) => {
  const word = unique('Zebra').replace(' ', '');
  await createList(page, unique('Find'));
  await addTask(page, `${word} one`);
  await addTask(page, `${word} two`);

  await page.getByLabel('Search all tasks').fill(word);

  await expect(page.getByRole('status').filter({ hasText: 'found' })).toHaveText('2 tasks found.');
});

/** The titles of the open tasks, top to bottom. */
const openTitles = async (page: Page) =>
  (await page.getByRole('region', { name: 'Open tasks' }).locator('.title').allInnerTexts()).map((t) =>
    t.trim(),
  );

const openRow = (page: Page, title: string) =>
  page.getByRole('region', { name: 'Open tasks' }).locator('li', { has: taskButton(page, title) });

/** One real finger from the middle of `target`, moving by (dx, dy). */
async function touchDrag(page: Page, target: Locator, dx: number, dy: number) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }],
    });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('@phone an open task can be dragged to another place by touch, and stays there', async ({ page }) => {
  await createList(page, unique('Sorting'));
  for (const title of ['Third', 'Second', 'First']) await addTask(page, title);
  await expect.poll(() => openTitles(page)).toEqual(['First', 'Second', 'Third']);

  const from = (await openRow(page, 'Third').boundingBox())!;
  const to = (await openRow(page, 'First').boundingBox())!;
  await touchDrag(page, openRow(page, 'Third').locator('[data-task-grip]'), 0, to.y - from.y - 4);

  await expect.poll(() => openTitles(page)).toEqual(['Third', 'First', 'Second']);
  await page.reload();
  await expect.poll(() => openTitles(page)).toEqual(['Third', 'First', 'Second']);
});

test('@phone swiping a task left uncovers a delete button; a tap elsewhere puts it away', async ({
  page,
}) => {
  await createList(page, unique('Swiping'));
  for (const title of ['Keep me', 'Toss me']) await addTask(page, title);
  const trash = page.getByRole('button', { name: 'Delete “Toss me”' });

  await touchDrag(page, taskButton(page, 'Toss me'), -120, 0);
  await expect(trash).toBeVisible();
  await expect(page.getByRole('region', { name: 'Task details' })).toHaveCount(0); // a swipe is not a tap

  await taskButton(page, 'Toss me').click(); // closes the row, nothing else
  await expect(trash).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Task details' })).toHaveCount(0);

  await touchDrag(page, taskButton(page, 'Toss me'), -120, 0);
  await trash.click();
  await expect(taskButton(page, 'Toss me')).toHaveCount(0);
  await expect(taskButton(page, 'Keep me')).toBeVisible();
  await page.reload();
  await expect(taskButton(page, 'Keep me')).toBeVisible();
  await expect(taskButton(page, 'Toss me')).toHaveCount(0);
});
