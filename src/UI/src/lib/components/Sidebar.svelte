<script lang="ts">
  import { app, store } from '../app.svelte';
  import { groupLists } from '../data/folderGroups';
  import { sortable } from '../sortable';
  import type { ListDto } from '../data/types';
  import FolderRow from './FolderRow.svelte';
  import Icon from './Icon.svelte';
  import SyncBadge from './SyncBadge.svelte';

  let { onpick, onclose }: { onpick: () => void; onclose: () => void } = $props();

  let name = $state('');
  let folderName = $state('');
  // Folders start folded away, so a long list of lists stays short. The one holding the open list is shown open (never
  // lose your place); a folder the person opened or folded themselves stays that way until the page is reloaded.
  let toggled = $state<Record<string, boolean>>({});

  const ui = $derived(app.state);
  const grouped = $derived(groupLists(ui.folders, ui.lists));

  const holdsOpenList = (group: { lists: ListDto[] }) =>
    ui.query === '' && group.lists.some((l) => l.id === ui.selectedListId);
  const isOpen = (group: { folder: { id: string }; lists: ListDto[] }) =>
    toggled[group.folder.id] ?? holdsOpenList(group);

  function create(event: SubmitEvent) {
    event.preventDefault();
    if (name.trim() === '') return;
    void store.createList(name);
    name = '';
    onpick();
  }

  function createFolder(event: SubmitEvent) {
    event.preventDefault();
    if (folderName.trim() === '') return;
    void store.createFolder(folderName);
    folderName = '';
  }
</script>

{#snippet item(list: ListDto)}
  <li data-sort-id={list.id}>
    <button
      type="button"
      class="list"
      aria-current={ui.query === '' && list.id === ui.selectedListId ? 'page' : undefined}
      onclick={() => {
        void store.selectList(list.id);
        onpick();
      }}
    >
      {list.name}
    </button>
    <span class="grip" data-list-grip aria-hidden="true"><Icon name="grip" size={18} /></span>
  </li>
{/snippet}

<nav aria-label="Lists">
  <div
    class="folders"
    {@attach sortable({
      item: '[data-sort-id]',
      handle: '[data-folder-grip]',
      onplace: (id, index) => void store.placeFolder(id, index),
    })}
  >
    {#each grouped.groups as group (group.folder.id)}
      <div class="group" data-sort-id={group.folder.id}>
        <FolderRow
          folder={group.folder}
          expanded={isOpen(group)}
          ontoggle={() => (toggled[group.folder.id] = !isOpen(group))}
          onrename={(next) => store.renameFolder(group.folder.id, next)}
          ondelete={() => store.deleteFolder(group.folder.id)}
          canMove={(move) => store.canMoveFolder(group.folder.id, move)}
          onmove={(move) => store.moveFolderTo(group.folder.id, move)}
        />
        {#if isOpen(group)}
          <ul
            class="in-folder"
            {@attach sortable({
              item: '[data-sort-id]',
              handle: '[data-list-grip]',
              onplace: (id, index) => void store.placeList(id, group.folder.id, index),
            })}
          >
            {#each group.lists as list (list.id)}
              {@render item(list)}
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </div>

  <ul
    {@attach sortable({
      item: '[data-sort-id]',
      handle: '[data-list-grip]',
      onplace: (id, index) => void store.placeList(id, null, index),
    })}
  >
    {#each grouped.loose as list (list.id)}
      {@render item(list)}
    {/each}
  </ul>

  <form class="new" onsubmit={create}>
    <span class="plus"><Icon name="plus" size={20} /></span>
    <input type="text" placeholder="New list" aria-label="New list name" maxlength="200" bind:value={name} />
  </form>
  <form class="new" onsubmit={createFolder}>
    <span class="plus"><Icon name="plus" size={20} /></span>
    <input
      type="text"
      placeholder="New folder"
      aria-label="New folder name"
      maxlength="200"
      bind:value={folderName}
    />
  </form>

  <SyncBadge onopen={onclose} />
</nav>

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .in-folder {
    margin-left: 0.9rem;
  }
  li {
    display: flex;
    align-items: stretch;
  }
  .list {
    flex: 1;
    min-width: 0;
    padding: 0.7rem 0.9rem;
    border-radius: 0.8rem;
    text-align: left;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .list:hover {
    background: var(--hover);
  }
  .list[aria-current='page'] {
    background: var(--accent-soft);
    color: var(--accent-text);
    font-weight: 700;
  }
  .new {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin-top: 0.75rem;
    padding: 0 0.9rem;
    color: var(--muted);
  }
  .plus {
    display: grid;
  }
  .new input {
    flex: 1;
    min-width: 0;
    padding: 0.6rem 0;
    border: 0;
    background: transparent;
    outline: none;
  }
</style>
