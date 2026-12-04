<script lang="ts">
  import { app, runtime } from '../app.svelte';
  import { describeSync } from '../syncLabel';

  let { onopen }: { onopen: () => void } = $props();

  // The label says "synced 5 min ago"; a clock tick keeps it from going stale while the app sits open.
  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });

  const label = $derived(describeSync(app.sync, runtime.mode, now));
</script>

<a class="badge" href="#/diagnostics" onclick={onopen} aria-label={`${label.text}. Open diagnostics`}>
  <span class="dot" data-tone={label.tone}></span>
  <span class="text">{label.text}</span>
</a>

<style>
  .badge {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    padding: 0.7rem 0.9rem;
    border-radius: 0.8rem;
    color: var(--muted);
    font-size: 0.85rem;
    text-decoration: none;
  }
  .badge:hover {
    background: var(--hover);
  }
  .dot {
    flex: none;
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 50%;
    background: var(--muted);
  }
  .dot[data-tone='ok'] {
    background: #34c759;
  }
  .dot[data-tone='busy'] {
    background: var(--accent);
  }
  .dot[data-tone='warn'] {
    background: var(--danger);
  }
</style>
