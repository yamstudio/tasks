<script lang="ts" module>
  export interface MenuItem {
    label: string;
    onselect?: () => void;
    danger?: boolean;
    /** For a choice among several (a folder to move to): marks the current one. */
    checked?: boolean;
    /** Opens a second level of choices inside the same menu. */
    children?: MenuItem[];
  }
</script>

<script lang="ts">
  import Icon from './Icon.svelte';

  let { label, items }: { label: string; items: MenuItem[] } = $props();

  // A native popover: it sits above everything (so the scrolling sidebar cannot clip it), and closes itself on a click
  // elsewhere or Escape and gives focus back to the button.
  const id = $props.id();
  let popover = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let trail = $state<MenuItem[]>([]);

  const shown = $derived(trail.length > 0 ? (trail[trail.length - 1]!.children ?? []) : items);

  const menuItems = () => [...(popover?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [])];
  const focusFirst = () => queueMicrotask(() => menuItems()[0]?.focus());

  function beforetoggle(event: ToggleEvent) {
    if (event.newState !== 'open' || !trigger || !popover) return;
    trail = [];
    const box = trigger.getBoundingClientRect();
    popover.style.top = `${box.bottom + 4}px`;
    popover.style.left = 'auto';
    popover.style.right = `${document.documentElement.clientWidth - box.right}px`;
  }

  // Keep the menu inside the screen: it is right-aligned to the button, so a button near the left edge (a phone) would
  // push it out of view.
  function keepOnScreen() {
    if (!popover) return;
    const margin = 8;
    const width = document.documentElement.clientWidth;
    const box = popover.getBoundingClientRect();
    if (box.left < margin) {
      popover.style.right = 'auto';
      popover.style.left = `${margin}px`;
    } else if (box.right > width - margin) {
      popover.style.left = 'auto';
      popover.style.right = `${margin}px`;
    }
  }

  function toggle(event: ToggleEvent) {
    if (event.newState !== 'open') return;
    keepOnScreen();
    focusFirst();
  }

  function choose(item: MenuItem) {
    if (item.children) {
      trail = [...trail, item];
      queueMicrotask(keepOnScreen);
      focusFirst();
      return;
    }
    popover?.hidePopover();
    item.onselect?.();
  }

  function back() {
    trail = trail.slice(0, -1);
    focusFirst();
  }

  function keydown(event: KeyboardEvent) {
    const all = menuItems();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => {
      event.preventDefault();
      all[(to + all.length) % all.length]?.focus();
    };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(all.length - 1);
    else if (event.key === 'ArrowLeft' && trail.length > 0) {
      event.preventDefault();
      back();
    }
  }
</script>

<button
  type="button"
  class="icon trigger"
  aria-label={label}
  aria-haspopup="menu"
  popovertarget={id}
  bind:this={trigger}
>
  <Icon name="more" size={20} />
</button>

<div
  {id}
  popover="auto"
  role="menu"
  tabindex="-1"
  aria-label={label}
  bind:this={popover}
  onbeforetoggle={beforetoggle}
  ontoggle={toggle}
  onkeydown={keydown}
>
  {#if trail.length > 0}
    <button type="button" role="menuitem" class="item back" onclick={back}>
      <Icon name="back" size={16} />
      {trail[trail.length - 1]!.label}
    </button>
  {/if}
  {#each shown as item, index (index)}
    <button
      type="button"
      role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={item.checked}
      aria-haspopup={item.children ? 'menu' : undefined}
      class="item"
      class:danger={item.danger}
      onclick={() => choose(item)}
    >
      <span class="text">{item.label}</span>
      {#if item.checked}
        <Icon name="check" size={16} />
      {:else if item.children}
        <Icon name="chevron" size={16} />
      {/if}
    </button>
  {/each}
</div>

<style>
  .trigger {
    color: var(--muted);
    width: 2rem;
    height: 2rem;
    flex: none;
  }
  [popover] {
    /* Placed from the button's position when it opens (see `beforetoggle`); the browser's default would centre it. */
    inset: auto;
    margin: 0;
    position: fixed;
    min-width: 11.5rem;
    max-width: min(20rem, 90vw);
    max-height: 60vh;
    overflow-y: auto;
    padding: 0.3rem;
    border: 1px solid var(--separator);
    border-radius: 0.9rem;
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0.65rem 0.8rem;
    border-radius: 0.6rem;
    text-align: left;
  }
  .item:hover,
  .item:focus-visible {
    background: var(--hover);
  }
  .text {
    flex: 1;
    overflow-wrap: anywhere;
  }
  .danger {
    color: var(--danger);
  }
  .back {
    color: var(--muted);
    font-weight: 600;
  }
</style>
