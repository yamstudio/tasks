<script lang="ts">
  import { onMount, tick } from 'svelte';

  import { app, store } from './lib/app.svelte';
  import Diagnostics from './lib/components/Diagnostics.svelte';
  import ErrorBanner from './lib/components/ErrorBanner.svelte';
  import Icon from './lib/components/Icon.svelte';
  import ListHeader from './lib/components/ListHeader.svelte';
  import Sidebar from './lib/components/Sidebar.svelte';
  import TaskDetail from './lib/components/TaskDetail.svelte';
  import TaskList from './lib/components/TaskList.svelte';
  import UpdateBanner from './lib/components/UpdateBanner.svelte';
  import { hashForList, isDiagnosticsHash, listIdFromHash } from './lib/route';
  import { createEdgeSwipe } from './lib/swipe';

  let menuOpen = $state(false);
  let page = $state<'lists' | 'diagnostics'>(isDiagnosticsHash(location.hash) ? 'diagnostics' : 'lists');
  let search = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const ui = $derived(app.state);
  const currentList = $derived(ui.lists.find((l) => l.id === ui.selectedListId));

  // On the phone the lists are a drawer and the task details cover the screen. While one of them is up, everything
  // behind it is `inert` (not focusable, not read out), and a closed drawer is inert too, so Tab cannot walk into it.
  const PHONE = '(max-width: 52rem)';
  let phone = $state(matchMedia(PHONE).matches);
  $effect(() => {
    const query = matchMedia(PHONE);
    const update = () => (phone = query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  });
  const drawerUp = $derived(phone && menuOpen);
  const detailUp = $derived(phone && ui.selectedTask !== null);

  let menuButton: HTMLButtonElement | undefined = $state();
  let sidebar: HTMLElement | undefined = $state();
  let detailPane: HTMLElement | undefined = $state();

  // Focus follows the overlays: into the drawer when it opens, and back to the button that opened it when it closes.
  let drawerWasUp = false;
  $effect(() => {
    const up = drawerUp;
    if (up === drawerWasUp) return;
    drawerWasUp = up;
    void tick().then(() => {
      if (up) {
        sidebar?.querySelector<HTMLElement>('button.list[aria-current="true"], button, input')?.focus();
      } else if (
        !document.activeElement ||
        document.activeElement === document.body ||
        sidebar?.contains(document.activeElement)
      ) {
        menuButton?.focus();
      }
    });
  });

  // The same for the details: focus the way out when they open, and return to the task that was opened when they close.
  let detailOpener: Element | null = null;
  let detailWasUp = false;
  $effect(() => {
    const up = detailUp;
    if (up === detailWasUp) return;
    detailWasUp = up;
    if (up) detailOpener = document.activeElement;
    void tick().then(() => {
      if (up) {
        detailPane?.querySelector<HTMLElement>('button.back')?.focus();
      } else if (detailOpener?.isConnected) {
        (detailOpener as HTMLElement).focus();
      }
    });
  });

  onMount(() => {
    void store.init(listIdFromHash(location.hash));
  });

  // Keep the address bar in step with the open list, so a reload or a bookmark lands in the same place.
  $effect(() => {
    const id = ui.selectedListId;
    if (page === 'lists' && id !== null && listIdFromHash(location.hash) !== id) {
      history.replaceState(null, '', hashForList(id));
    }
  });

  function onhashchange() {
    if (isDiagnosticsHash(location.hash)) {
      page = 'diagnostics';
      return;
    }
    page = 'lists';
    const id = listIdFromHash(location.hash);
    if (id !== null && id !== ui.selectedListId) void store.selectList(id);
  }

  /** A list was picked in the sidebar: show lists (leaving the diagnostics page if it was open) and close the drawer. */
  function showLists() {
    menuOpen = false;
    if (page === 'lists') return;
    page = 'lists';
    if (ui.selectedListId !== null) history.replaceState(null, '', hashForList(ui.selectedListId));
  }

  // A swipe right from the left edge opens the lists drawer, as on iOS. Only on the phone layout (where the lists are a
  // drawer), and not while the task details cover the screen.
  const edgeSwipe = createEdgeSwipe();
  const phoneLayout = () => matchMedia('(max-width: 52rem)').matches;

  function ontouchstart(event: TouchEvent) {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch || menuOpen || ui.selectedTask !== null || !phoneLayout()) {
      edgeSwipe.end();
      return;
    }
    edgeSwipe.start(touch.clientX, touch.clientY);
  }

  function ontouchmove(event: TouchEvent) {
    const touch = event.touches[0];
    if (touch && edgeSwipe.move(touch.clientX, touch.clientY)) menuOpen = true;
  }

  /** Escape closes whatever covers the screen on the phone (a menu or a field that holds text takes the key first). */
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector(':popover-open')) return;
    // A field that holds text keeps Escape for itself (a rename cancels); an empty one has nothing to cancel.
    const field = event.target;
    if ((field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== '')
      return;
    if (detailUp) store.selectTask(null);
    else if (drawerUp) menuOpen = false;
  }

  function onsearch(event: Event & { currentTarget: HTMLInputElement }) {
    search = event.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void store.setQuery(search), 250);
  }
</script>

<svelte:window
  {onhashchange}
  {onkeydown}
  {ontouchstart}
  {ontouchmove}
  ontouchend={edgeSwipe.end}
  ontouchcancel={edgeSwipe.end}
/>

<div class={['shell', { 'has-detail': ui.selectedTask !== null }]}>
  <header class="topbar" inert={detailUp}>
    <button
      type="button"
      bind:this={menuButton}
      class="icon menu"
      aria-label="Lists"
      aria-expanded={menuOpen}
      onclick={() => (menuOpen = !menuOpen)}
    >
      <Icon name="menu" />
    </button>
    <label class="search">
      <Icon name="search" size={18} />
      <input
        type="search"
        placeholder="Search"
        aria-label="Search all tasks"
        value={search}
        oninput={onsearch}
      />
    </label>
  </header>

  {#if menuOpen}
    <button type="button" class="scrim" aria-label="Close lists" onclick={() => (menuOpen = false)}></button>
  {/if}

  <aside class={['sidebar', { open: menuOpen }]} bind:this={sidebar} inert={phone && !menuOpen}>
    <Sidebar onpick={showLists} onclose={() => (menuOpen = false)} />
  </aside>

  <main inert={drawerUp || detailUp}>
    {#if page === 'diagnostics'}
      <Diagnostics />
    {:else if ui.query === '' && currentList}
      {#key currentList.id}
        <ListHeader
          list={currentList}
          folders={ui.folders}
          onrename={(name) => store.renameList(currentList.id, name)}
          ondelete={() => store.deleteList(currentList.id)}
          onmove={(folderId) => store.moveList(currentList.id, folderId)}
          canReorder={(move) => store.canMoveList(currentList.id, move)}
          onreorder={(move) => store.moveListTo(currentList.id, move)}
        />
      {/key}
    {:else if ui.query !== ''}
      <h2 class="title">Search</h2>
    {/if}
    {#if page === 'lists'}
      {#if ui.lists.length === 0 && app.sync !== null && app.sync.lastSyncedAt === null}
        <p class="first-sync" role="status">
          {app.sync.problem ? 'Waiting to reach the server for the first time…' : 'Getting your tasks…'}
        </p>
      {/if}
      <TaskList />
    {/if}
  </main>

  {#if ui.selectedTask}
    <aside
      class="detail-pane"
      bind:this={detailPane}
      role={phone ? 'dialog' : undefined}
      aria-modal={phone ? 'true' : undefined}
      aria-label={phone ? 'Task details' : undefined}
    >
      {#key ui.selectedTask.id}
        <TaskDetail task={ui.selectedTask} />
      {/key}
    </aside>
  {/if}
</div>

<ErrorBanner message={ui.error} ondismiss={() => store.dismissError()} />
<UpdateBanner />

<style>
  .shell {
    display: grid;
    min-height: 100dvh;
    grid-template-columns: 17rem minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    grid-template-areas:
      'side top'
      'side main';
  }
  .shell.has-detail {
    grid-template-columns: 17rem minmax(0, 1fr) 24rem;
    grid-template-areas:
      'side top detail'
      'side main detail';
  }
  .topbar {
    grid-area: top;
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: calc(0.6rem + env(safe-area-inset-top)) 1rem 0.6rem;
    background: var(--glass);
    backdrop-filter: blur(24px) saturate(180%);
    -webkit-backdrop-filter: blur(24px) saturate(180%);
  }
  .menu {
    display: none;
  }
  .first-sync {
    margin: 2rem 1rem;
    color: var(--muted);
    text-align: center;
  }
  .search {
    flex: 1;
    max-width: 28rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0 0.8rem;
    border-radius: 999px;
    background: var(--fill);
    color: var(--muted);
  }
  .search input {
    flex: 1;
    min-width: 0;
    padding: 0.55rem 0;
    border: 0;
    background: transparent;
    outline: none;
    color: var(--text);
  }
  .sidebar {
    grid-area: side;
    position: sticky;
    top: 0;
    height: 100dvh;
    overflow-y: auto;
    padding: calc(1rem + env(safe-area-inset-top)) 0.75rem 1rem;
    background: var(--glass);
    backdrop-filter: blur(24px) saturate(180%);
    -webkit-backdrop-filter: blur(24px) saturate(180%);
    border-right: 1px solid var(--separator);
  }
  main {
    grid-area: main;
    padding: 0.5rem 1.25rem calc(3rem + env(safe-area-inset-bottom));
    max-width: 46rem;
    width: 100%;
    margin: 0 auto;
  }
  .title {
    margin: 0.5rem 0 1rem;
    font-size: 2.1rem;
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .detail-pane {
    grid-area: detail;
    position: sticky;
    top: 0;
    height: 100dvh;
    overflow-y: auto;
    padding-top: env(safe-area-inset-top);
    background: var(--bg);
    border-left: 1px solid var(--separator);
  }

  /* Phone: one pane at a time. Lists slide in from the left; the detail covers the screen. */
  @media (max-width: 52rem) {
    .shell,
    .shell.has-detail {
      grid-template-columns: minmax(0, 1fr);
      grid-template-areas:
        'top'
        'main';
    }
    .menu {
      display: grid;
    }
    .scrim {
      position: fixed;
      inset: 0;
      z-index: 25;
      background: rgb(0 0 0 / 0.32);
    }
    .sidebar {
      /* Nearly opaque: the drawer sits over content, and blurred text showing through reads as a bug. */
      background: color-mix(in srgb, var(--bg) 94%, transparent);
      position: fixed;
      inset: 0 auto 0 0;
      z-index: 30;
      width: min(80vw, 20rem);
      transform: translateX(-105%);
      transition: transform 0.22s ease;
      box-shadow: var(--shadow);
    }
    .sidebar.open {
      transform: none;
    }
    .detail-pane {
      position: fixed;
      inset: 0;
      z-index: 40;
      height: auto;
      border: 0;
    }
  }
</style>
