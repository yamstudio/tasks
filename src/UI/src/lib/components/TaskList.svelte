<script lang="ts">
  import { app, store } from '../app.svelte';
  import { localIsoDate } from '../data/dates';
  import { watchToday } from '../dayClock';
  import type { TaskDto } from '../data/types';
  import { sortable } from '../sortable';
  import AddTask from './AddTask.svelte';
  import Icon from './Icon.svelte';
  import TaskRow from './TaskRow.svelte';

  const ui = $derived(app.state);
  const searching = $derived(ui.query !== '');
  // The day can change while the app stays open: follow it, so overdue and today labels do not go stale.
  let today = $state(localIsoDate());
  $effect(() => watchToday((day) => (today = day)));
  const listNames = $derived(new Map(ui.lists.map((l) => [l.id, l.name])));
  const selectedId = $derived(ui.selectedTask?.id);
  // What a screen reader hears when a search finishes (the visible text changes silently otherwise).
  const announcement = $derived(
    !searching || ui.searching
      ? ''
      : ui.results.length === 0
        ? 'Nothing found.'
        : `${ui.results.length} ${ui.results.length === 1 ? 'task' : 'tasks'} found.`,
  );
</script>

{#snippet row(task: TaskDto, showList: boolean, draggable = false)}
  <TaskRow
    {task}
    {today}
    selected={task.id === selectedId}
    listName={showList ? listNames.get(task.listId) : undefined}
    {draggable}
    ontoggle={() => store.toggleDone(task.id)}
    onstar={() => store.toggleStar(task.id)}
    onopen={() => store.selectTask(task.id)}
    ondelete={() => store.deleteTask(task.id)}
  />
{/snippet}

<div class="sr-only" role="status">{announcement}</div>

{#if searching}
  <section aria-label="Search results" aria-busy={ui.searching}>
    {#if ui.searching && ui.results.length === 0}
      <p class="empty">Searching…</p>
    {:else if ui.results.length === 0}
      <p class="empty">Nothing found.</p>
    {:else}
      <ul class="card">
        {#each ui.results as task (task.id)}
          {@render row(task, true)}
        {/each}
      </ul>
    {/if}
  </section>
{:else if ui.selectedListId !== null}
  <AddTask onadd={(title) => store.addTask(title)} />

  <section aria-label="Open tasks" aria-busy={ui.openLoading}>
    {#if ui.openLoading}
      <p class="empty">Loading…</p>
    {:else if ui.open.length === 0}
      <p class="empty">Nothing to do here.</p>
    {:else}
      <ul
        class="card"
        {@attach sortable({
          item: '[data-sort-id]',
          handle: '[data-task-grip]',
          onplace: (id, index) => void store.placeTask(id, index),
        })}
      >
        {#each ui.open as task (task.id)}
          {@render row(task, false, ui.open.length > 1)}
        {/each}
      </ul>
    {/if}
  </section>

  <section class="completed" aria-label="Completed tasks">
    <button
      type="button"
      class="fold"
      aria-expanded={ui.completed.expanded}
      onclick={() => store.setCompletedExpanded(!ui.completed.expanded)}
    >
      <span class={['chevron', { open: ui.completed.expanded }]}><Icon name="chevron" size={18} /></span>
      Completed
    </button>
    {#if ui.completed.expanded}
      {#if ui.completed.loading && ui.completed.items.length === 0}
        <p class="empty">Loading…</p>
      {:else if ui.completed.items.length === 0}
        <p class="empty">Nothing completed yet.</p>
      {:else}
        <ul class="card">
          {#each ui.completed.items as task (task.id)}
            {@render row(task, false)}
          {/each}
        </ul>
        {#if ui.completed.hasMore}
          <button
            type="button"
            class="more"
            disabled={ui.completed.loading}
            onclick={() => store.loadMoreCompleted()}
          >
            {ui.completed.loading ? 'Loading…' : 'Show more'}
          </button>
        {/if}
      {/if}
    {/if}
  </section>
{:else if ui.listsLoaded}
  <p class="empty">Create a list to get started.</p>
{/if}

<style>
  .card {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--surface);
    border-radius: var(--radius);
    overflow: hidden;
    box-shadow: var(--shadow-card);
  }
  .empty {
    margin: 1.5rem 0;
    text-align: center;
    color: var(--muted);
  }
  .completed {
    margin-top: 1.25rem;
  }
  .fold {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.4rem 0.25rem;
    margin-bottom: 0.4rem;
    font-weight: 600;
    color: var(--muted);
  }
  .chevron {
    display: grid;
    transition: transform 0.15s;
  }
  .chevron.open {
    transform: rotate(90deg);
  }
  .more {
    display: block;
    margin: 0.75rem auto 0;
    padding: 0.55rem 1.1rem;
    border-radius: 999px;
    background: var(--surface);
    color: var(--accent-text);
    font-weight: 600;
    box-shadow: var(--shadow-card);
  }
</style>
