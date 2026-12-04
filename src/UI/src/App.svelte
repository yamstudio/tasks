<script lang="ts">
  import { onMount } from 'svelte';

  import { app, store } from './lib/app.svelte';
  import ErrorBanner from './lib/components/ErrorBanner.svelte';
  import Icon from './lib/components/Icon.svelte';
  import ListHeader from './lib/components/ListHeader.svelte';
  import Sidebar from './lib/components/Sidebar.svelte';
  import TaskDetail from './lib/components/TaskDetail.svelte';
  import TaskList from './lib/components/TaskList.svelte';
  import { hashForList, listIdFromHash } from './lib/route';

  let menuOpen = $state(false);
  let search = $state('');
  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  const ui = $derived(app.state);
  const currentList = $derived(ui.lists.find((l) => l.id === ui.selectedListId));

  onMount(() => {
    void store.init(listIdFromHash(location.hash));
  });

  // Keep the address bar in step with the open list, so a reload or a bookmark lands in the same place.
  $effect(() => {
    const id = ui.selectedListId;
    if (id !== null && listIdFromHash(location.hash) !== id) history.replaceState(null, '', hashForList(id));
  });

  function onhashchange() {
    const id = listIdFromHash(location.hash);
    if (id !== null && id !== ui.selectedListId) void store.selectList(id);
  }

  function onsearch(event: Event & { currentTarget: HTMLInputElement }) {
    search = event.currentTarget.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void store.setQuery(search), 250);
  }
</script>

<svelte:window {onhashchange} />

<div class="shell" class:has-detail={ui.selectedTask !== null}>
  <header class="topbar">
    <button
      type="button"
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

  <aside class="sidebar" class:open={menuOpen}>
    <Sidebar onpick={() => (menuOpen = false)} />
  </aside>

  <main>
    {#if ui.query === '' && currentList}
      {#key currentList.id}
        <ListHeader
          list={currentList}
          onrename={(name) => store.renameList(currentList.id, name)}
          ondelete={() => store.deleteList(currentList.id)}
        />
      {/key}
    {:else if ui.query !== ''}
      <h2 class="title">Search</h2>
    {/if}
    <TaskList />
  </main>

  {#if ui.selectedTask}
    <aside class="detail-pane">
      {#key ui.selectedTask.id}
        <TaskDetail task={ui.selectedTask} />
      {/key}
    </aside>
  {/if}
</div>

<ErrorBanner message={ui.error} ondismiss={() => store.dismissError()} />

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
