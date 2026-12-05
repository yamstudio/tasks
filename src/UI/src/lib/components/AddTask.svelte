<script lang="ts">
  import Icon from './Icon.svelte';

  let { onadd }: { onadd: (title: string) => void } = $props();
  let title = $state('');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (title.trim() === '') return;
    onadd(title);
    title = '';
  }
</script>

<form class="add" onsubmit={submit}>
  <span class="plus"><Icon name="plus" /></span>
  <input
    enterkeyhint="done"
    type="text"
    placeholder="Add a task"
    aria-label="New task title"
    maxlength="500"
    bind:value={title}
  />
</form>

<style>
  .add {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0 0.75rem;
    margin-bottom: 0.75rem;
    border-radius: 0.75rem;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .add:focus-within {
    border-color: var(--accent);
  }
  .plus {
    color: var(--accent);
    display: grid;
  }
  input {
    flex: 1;
    min-width: 0;
    padding: 0.8rem 0;
    border: 0;
    background: transparent;
    outline: none;
  }
</style>
