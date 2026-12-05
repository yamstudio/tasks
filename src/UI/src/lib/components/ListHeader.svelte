<script lang="ts">
  import { focusOnMount } from '../attach';
  import type { Move } from '../data/rank';
  import type { FolderDto, ListDto } from '../data/types';
  import { moveMenu } from './moveMenu';
  import OverflowMenu, { type MenuItem } from './OverflowMenu.svelte';

  interface Props {
    list: ListDto;
    folders: FolderDto[];
    onrename: (name: string) => void;
    ondelete: () => void;
    onmove: (folderId: string | null) => void;
    canReorder: (move: Move) => boolean;
    onreorder: (move: Move) => void;
  }
  let { list, folders, onrename, ondelete, onmove, canReorder, onreorder }: Props = $props();

  // A list whose folder was deleted keeps the stale id; it is shown (and picked) as "No folder".
  const current = $derived(folders.some((f) => f.id === list.folderId) ? list.folderId : null);

  const items = $derived<MenuItem[]>([
    { label: 'Rename', onselect: startRename },
    // Only worth offering once there is a folder to move to.
    ...(folders.length === 0
      ? []
      : [
          {
            label: 'Move to folder',
            children: [
              { label: 'No folder', checked: current === null, onselect: () => onmove(null) },
              ...folders.map((f) => ({
                label: f.name,
                checked: current === f.id,
                onselect: () => onmove(f.id),
              })),
            ],
          },
        ]),
    ...moveMenu(canReorder, onreorder),
    { label: 'Delete', danger: true, onselect: () => (mode = 'confirm-delete') },
  ]);

  let mode = $state<'view' | 'rename' | 'confirm-delete'>('view');
  let draft = $state('');

  function startRename() {
    draft = list.name;
    mode = 'rename';
  }

  function finishRename() {
    const name = draft.trim();
    if (mode === 'rename' && name !== '' && name !== list.name) onrename(name);
    mode = 'view';
  }
</script>

<div class="header">
  {#if mode === 'rename'}
    <input
      class="rename"
      aria-label="List name"
      maxlength="200"
      bind:value={draft}
      {@attach focusOnMount}
      onblur={finishRename}
      onkeydown={(e) => {
        if (e.key === 'Enter') finishRename();
        if (e.key === 'Escape') mode = 'view';
      }}
    />
  {:else}
    <h2>{list.name}</h2>
    {#if mode === 'confirm-delete'}
      <span class="confirm" role="group" aria-label="Delete this list?">
        <span>Delete this list and its tasks?</span>
        <button
          type="button"
          class="danger"
          onclick={() => {
            mode = 'view';
            ondelete();
          }}
        >
          Delete
        </button>
        <button type="button" onclick={() => (mode = 'view')}>Cancel</button>
      </span>
    {:else}
      <OverflowMenu label={`More actions for list ${list.name}`} {items} />
    {/if}
  {/if}
</div>

<style>
  .header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 1rem;
    margin: 0.5rem 0 1rem;
  }
  h2 {
    margin: 0;
    font-size: 2.1rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }
  .rename {
    flex: 1;
    min-width: 0;
    font: inherit;
    font-size: 2.1rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    border: 0;
    border-bottom: 2px solid var(--accent);
    background: transparent;
    outline: none;
  }
  .confirm {
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    font-size: 0.9rem;
    color: var(--muted);
  }
  button {
    color: var(--accent-text);
    font-weight: 600;
  }
  .danger {
    color: var(--danger);
  }
</style>
