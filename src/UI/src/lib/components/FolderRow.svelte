<script lang="ts">
  import { focusOnMount } from '../attach';
  import type { Move } from '../data/rank';
  import type { FolderDto } from '../data/types';
  import Icon from './Icon.svelte';
  import { moveMenu } from './moveMenu';
  import OverflowMenu from './OverflowMenu.svelte';

  interface Props {
    folder: FolderDto;
    expanded: boolean;
    ontoggle: () => void;
    onrename: (name: string) => void;
    ondelete: () => void;
    canMove: (move: Move) => boolean;
    onmove: (move: Move) => void;
  }
  let { folder, expanded, ontoggle, onrename, ondelete, canMove, onmove }: Props = $props();

  let mode = $state<'view' | 'rename' | 'confirm-delete'>('view');
  let draft = $state('');

  function startRename() {
    draft = folder.name;
    mode = 'rename';
  }

  function finishRename() {
    const name = draft.trim();
    if (mode === 'rename' && name !== '' && name !== folder.name) onrename(name);
    mode = 'view';
  }
</script>

<div class="folder">
  {#if mode === 'rename'}
    <input
      class="rename"
      aria-label="Folder name"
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
    <button type="button" class="toggle" aria-expanded={expanded} onclick={ontoggle}>
      <span class={['chevron', { open: expanded }]}><Icon name="chevron" size={16} /></span>
      <span class="name">{folder.name}</span>
    </button>
    {#if mode === 'confirm-delete'}
      <span class="confirm" role="group" aria-label="Delete this folder?">
        <span>Delete the folder? Its lists are kept.</span>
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
      <OverflowMenu
        label={`More actions for folder ${folder.name}`}
        items={[
          { label: 'Rename', onselect: startRename },
          ...moveMenu(canMove, onmove),
          { label: 'Delete', danger: true, onselect: () => (mode = 'confirm-delete') },
        ]}
      />
      <span class="grip" data-folder-grip aria-hidden="true"><Icon name="grip" size={18} /></span>
    {/if}
  {/if}
</div>

<style>
  .folder {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.5rem;
    margin-top: 0.4rem;
  }
  .toggle {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    flex: 1;
    min-width: 0;
    padding: 0.55rem 0.9rem;
    border-radius: 0.8rem;
    text-align: left;
    font-weight: 700;
    color: var(--muted);
  }
  .toggle:hover {
    background: var(--hover);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .chevron {
    display: grid;
    transition: transform 0.15s;
  }
  .chevron.open {
    transform: rotate(90deg);
  }
  .confirm {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .confirm {
    flex-basis: 100%;
    padding: 0 0.9rem 0.4rem;
  }
  .confirm button {
    color: var(--accent-text);
    font-weight: 600;
  }
  .danger {
    color: var(--danger);
  }
  .rename {
    flex: 1;
    min-width: 0;
    margin: 0 0.9rem;
    padding: 0.5rem 0;
    font: inherit;
    font-weight: 700;
    border: 0;
    border-bottom: 2px solid var(--accent);
    background: transparent;
    outline: none;
  }
</style>
