<script lang="ts">
  import { app, store } from '../app.svelte';
  import Icon from './Icon.svelte';
  import SyncBadge from './SyncBadge.svelte';

  let { onpick, onclose }: { onpick: () => void; onclose: () => void } = $props();

  let name = $state('');

  const ui = $derived(app.state);

  function create(event: SubmitEvent) {
    event.preventDefault();
    if (name.trim() === '') return;
    void store.createList(name);
    name = '';
    onpick();
  }
</script>

<nav aria-label="Lists">
  <ul>
    {#each ui.lists as list (list.id)}
      <li>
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
      </li>
    {/each}
  </ul>

  <form class="new" onsubmit={create}>
    <span class="plus"><Icon name="plus" size={20} /></span>
    <input type="text" placeholder="New list" aria-label="New list name" maxlength="200" bind:value={name} />
  </form>

  <SyncBadge onopen={onclose} />
</nav>

<style>
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .list {
    width: 100%;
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
