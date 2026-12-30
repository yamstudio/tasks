<script lang="ts">
  import { untrack } from 'svelte';

  import { app, store } from '../app.svelte';
  import type { TaskDto } from '../data/types';
  import Icon from './Icon.svelte';

  let { task }: { task: TaskDto } = $props();

  // The text fields are drafts: plain local state, taken from the task once when the panel opens (the app remounts
  // the panel for each task) and saved when the person leaves the field. They must not be derived from `task`:
  // every store update hands over a fresh task object, and a derived draft would be reset under their fingers.
  let title = $state(untrack(() => task.title));
  let notes = $state(untrack(() => task.notes ?? ''));
  let newStep = $state('');
  let confirmingDelete = $state(false);

  const steps = $derived(app.state.steps);
  const done = $derived(task.completedAt !== null);

  function saveTitle() {
    const next = title.trim();
    if (next === '') {
      title = task.title;
      return;
    }
    title = next;
    if (next !== task.title) void store.updateTask(task.id, { title: next });
  }

  function saveNotes() {
    if (notes !== (task.notes ?? '')) void store.updateTask(task.id, { notes });
  }

  function addStep(event: SubmitEvent) {
    event.preventDefault();
    void store.addStep(newStep);
    newStep = '';
  }
</script>

<section class="detail" aria-label="Task details">
  <header>
    <button type="button" class="icon back" aria-label="Close details" onclick={() => store.selectTask(null)}>
      <Icon name="back" />
    </button>
    <button
      type="button"
      class={['icon', 'star', { on: task.starred }]}
      aria-pressed={task.starred}
      aria-label={task.starred ? 'Remove star' : 'Star'}
      onclick={() => store.toggleStar(task.id)}
    >
      <Icon name={task.starred ? 'star-fill' : 'star'} />
    </button>
  </header>

  <div class="card title-row">
    <input
      class="check"
      type="checkbox"
      checked={done}
      aria-label={done ? 'Mark as not done' : 'Mark as done'}
      onchange={() => store.toggleDone(task.id)}
    />
    <input
      class={['title', { done }]}
      aria-label="Title"
      maxlength="500"
      bind:value={title}
      onblur={saveTitle}
      onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  </div>

  <div class="card steps">
    <ul>
      {#each steps as step (step.id)}
        <li>
          <input
            class="check small"
            type="checkbox"
            checked={step.completedAt !== null}
            aria-label={`Mark step “${step.title}” as done`}
            onchange={() =>
              store.updateStep(step.id, {
                completedAt: step.completedAt === null ? new Date().toISOString() : null,
              })}
          />
          <span class={{ done: step.completedAt !== null }}>{step.title}</span>
          <button
            type="button"
            class="icon"
            aria-label={`Delete step “${step.title}”`}
            onclick={() => store.deleteStep(step.id)}
          >
            <Icon name="close" size={18} />
          </button>
        </li>
      {/each}
    </ul>
    <form class="add-step" onsubmit={addStep}>
      <span class="plus"><Icon name="plus" size={20} /></span>
      <input
        type="text"
        placeholder="Add a step"
        aria-label="New step title"
        enterkeyhint="done"
        maxlength="500"
        bind:value={newStep}
      />
    </form>
  </div>

  <div class="card due">
    <label for="due">Due</label>
    <input
      id="due"
      type="date"
      value={task.dueDate ?? ''}
      onchange={(e) => store.updateTask(task.id, { dueDate: e.currentTarget.value || null })}
    />
    {#if task.dueDate}
      <button
        type="button"
        class="icon"
        aria-label="Clear due date"
        onclick={() => store.updateTask(task.id, { dueDate: null })}
      >
        <Icon name="close" size={18} />
      </button>
    {/if}
  </div>

  <div class="card">
    <textarea aria-label="Notes" placeholder="Add a note" rows="6" bind:value={notes} onblur={saveNotes}
    ></textarea>
  </div>

  <footer>
    {#if confirmingDelete}
      <span>Delete this task?</span>
      <button
        type="button"
        class="danger"
        onclick={() => {
          confirmingDelete = false;
          void store.deleteTask(task.id);
        }}
      >
        Delete
      </button>
      <button type="button" onclick={() => (confirmingDelete = false)}>Cancel</button>
    {:else}
      <button type="button" class="danger" onclick={() => (confirmingDelete = true)}>
        <Icon name="trash" size={18} /> Delete task
      </button>
    {/if}
  </footer>
</section>

<style>
  .detail {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.75rem;
  }
  header {
    display: flex;
    justify-content: space-between;
  }
  .card {
    background: var(--surface);
    border-radius: var(--radius);
    box-shadow: var(--shadow-card);
    padding: 0.25rem 0.9rem;
  }
  .title-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.9rem;
  }
  .title {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font-size: 1.2rem;
    font-weight: 700;
  }
  .title.done {
    color: var(--muted);
    text-decoration: line-through;
  }
  .check {
    appearance: none;
    flex: none;
    width: 1.55rem;
    height: 1.55rem;
    border: 2px solid var(--faint);
    border-radius: 50%;
    display: grid;
    place-content: center;
    cursor: pointer;
  }
  /* The circle is small; the touch target around it is not (about 2.8rem square, 44px or more). */
  .check {
    position: relative;
  }
  .check::before {
    content: '';
    position: absolute;
    inset: -0.7rem;
  }
  .check.small {
    width: 1.25rem;
    height: 1.25rem;
  }
  .check:checked {
    background: var(--accent);
    border-color: var(--accent);
  }
  .check:checked::after {
    content: '';
    width: 0.35rem;
    height: 0.65rem;
    margin-top: -0.1rem;
    border: solid var(--on-accent);
    border-width: 0 2.5px 2.5px 0;
    transform: rotate(45deg);
  }
  .steps ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .steps li {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 2.6rem;
    border-bottom: 1px solid var(--separator);
  }
  .steps li span {
    flex: 1;
    overflow-wrap: anywhere;
  }
  span.done {
    color: var(--muted);
    text-decoration: line-through;
  }
  .add-step {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--muted);
  }
  .plus {
    display: grid;
    color: var(--accent);
  }
  .add-step input {
    flex: 1;
    min-width: 0;
    padding: 0.7rem 0;
    border: 0;
    background: transparent;
  }
  .due {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.4rem 0.9rem;
  }
  .due label {
    font-weight: 600;
  }
  .due input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font: inherit;
    text-align: right;
  }
  textarea {
    width: 100%;
    padding: 0.6rem 0;
    border: 0;
    background: transparent;
    resize: vertical;
  }
  .star.on {
    color: var(--accent);
  }
  footer {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    justify-content: center;
    color: var(--muted);
  }
  footer button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-weight: 600;
  }
  .danger {
    color: var(--danger);
  }
</style>
