<script lang="ts">
  import { flushSync } from 'svelte';

  import { dueLabel } from '../data/dates';
  import type { TaskDto } from '../data/types';
  import { rowSwipe } from '../rowSwipe';
  import Icon from './Icon.svelte';

  interface Props {
    task: TaskDto;
    today: string;
    selected?: boolean;
    /** Shown in search results, where tasks from every list are mixed. */
    listName?: string;
    /** Shows the grip that drags the row to another place (the list around it handles the drag). */
    draggable?: boolean;
    ontoggle: () => void;
    onstar: () => void;
    onopen: () => void;
    ondelete: () => void;
  }
  let {
    task,
    today,
    selected = false,
    listName,
    draggable = false,
    ontoggle,
    onstar,
    onopen,
    ondelete,
  }: Props = $props();

  const done = $derived(task.completedAt !== null);
  const due = $derived(task.dueDate ? dueLabel(task.dueDate, today) : null);
  // The delete button exists only while the row is swiped: long lists do not carry one per row.
  let revealed = $state(false);
</script>

<li
  class="row"
  class:selected
  class:done
  data-sort-id={task.id}
  {@attach rowSwipe({
    content: '.content',
    onreveal: (next) => {
      revealed = next;
      flushSync();
    },
  })}
>
  <div class="content">
    <input
      class="check"
      type="checkbox"
      checked={done}
      aria-label={done ? `Mark “${task.title}” as not done` : `Mark “${task.title}” as done`}
      onchange={ontoggle}
    />
    <button type="button" class="body" aria-current={selected ? 'true' : undefined} onclick={onopen}>
      <span class="title">{task.title}</span>
      {#if listName || due || task.notes}
        <span class="meta">
          {#if listName}<span>{listName}</span>{/if}
          {#if due}<span class="due {due.tone}">{due.text}</span>{/if}
          {#if task.notes}<span>Notes</span>{/if}
        </span>
      {/if}
    </button>
    <button
      type="button"
      class="star icon"
      class:on={task.starred}
      aria-pressed={task.starred}
      aria-label={task.starred ? `Remove star from “${task.title}”` : `Star “${task.title}”`}
      onclick={onstar}
    >
      <Icon name={task.starred ? 'star-fill' : 'star'} />
    </button>
    {#if draggable}
      <span class="grip" data-task-grip aria-hidden="true"><Icon name="grip" size={18} /></span>
    {/if}
  </div>
  {#if revealed}
    <button
      type="button"
      class="delete"
      data-swipe-action
      aria-label={`Delete “${task.title}”`}
      onclick={ondelete}
    >
      <Icon name="trash" />
    </button>
  {/if}
</li>

<style>
  .row {
    position: relative;
    touch-action: pan-y pinch-zoom; /* sideways movement is the swipe's */
    border-bottom: 1px solid var(--separator);
    /* Off-screen rows are not laid out or painted: long lists stay instant without a virtual list. */
    content-visibility: auto;
    contain-intrinsic-size: auto 3.25rem;
  }
  .row:last-child {
    border-bottom: 0;
  }
  /* Opaque, so that the delete button behind shows only where the content has slid away from it. */
  .content {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0 0.25rem 0 0.9rem;
    min-height: 3.25rem;
    background: var(--surface);
    transition: transform 0.15s ease-out;
  }
  .row.selected .content {
    background: linear-gradient(var(--accent-soft), var(--accent-soft)), var(--surface);
  }
  .delete {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 4.5rem; /* ACTION_WIDTH */
    display: grid;
    place-content: center;
    background: var(--danger);
    color: var(--surface);
  }
  .grip {
    align-self: stretch;
    width: 2rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .content {
      transition: none;
    }
  }
  .check {
    appearance: none;
    flex: none;
    width: 1.55rem;
    height: 1.55rem;
    margin: 0 0.75rem 0 0;
    border: 2px solid var(--faint);
    border-radius: 50%;
    display: grid;
    place-content: center;
    cursor: pointer;
    transition:
      background 0.15s,
      border-color 0.15s;
  }
  /* The circle is small; the touch target around it is not (about 3rem square, over 44px). */
  .check {
    position: relative;
  }
  .check::before {
    content: '';
    position: absolute;
    inset: -0.75rem;
  }
  .check:checked {
    background: var(--accent);
    border-color: var(--accent);
  }
  .check:checked::after {
    content: '';
    width: 0.4rem;
    height: 0.75rem;
    margin-top: -0.1rem;
    border: solid var(--on-accent);
    border-width: 0 2.5px 2.5px 0;
    transform: rotate(45deg);
  }
  .check:focus-visible,
  .body:focus-visible,
  .star:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    padding: 0.55rem 0.25rem;
    text-align: left;
    border-radius: 0.5rem;
  }
  .title {
    overflow-wrap: anywhere;
  }
  .done .title {
    color: var(--muted);
    text-decoration: line-through;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .due.overdue {
    color: var(--danger);
  }
  .due.today {
    color: var(--accent-text);
    font-weight: 600;
  }
  .star {
    color: var(--muted);
  }
  .star.on {
    color: var(--accent);
  }
</style>
