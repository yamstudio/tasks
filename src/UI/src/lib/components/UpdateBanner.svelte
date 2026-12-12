<script lang="ts">
  import { app } from '../app.svelte';

  let applying = $state(false);

  async function update() {
    applying = true;
    await app.applyUpdate();
  }
</script>

{#if app.updateReady || app.sync?.problem?.kind === 'update'}
  <div class="banner" role="status">
    <span>A new version of Tasks is ready.</span>
    <button type="button" onclick={update} disabled={applying}>{applying ? 'Updating…' : 'Reload'}</button>
  </div>
{/if}

<style>
  .banner {
    position: fixed;
    /* Centred by margins: with `left: 50%` only half the screen would be there to lay the text out in. */
    left: 0;
    right: 0;
    margin: 0 auto;
    width: fit-content;
    top: calc(0.75rem + env(safe-area-inset-top));
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: min(92vw, 32rem);
    padding: 0.5rem 0.6rem 0.5rem 1rem;
    border-radius: 1.5rem; /* still a pill on one line, and holds the text if it wraps */
    background: var(--text);
    color: var(--bg);
    box-shadow: var(--shadow);
  }
  button {
    flex: none;
    padding: 0.35rem 0.9rem;
    border-radius: 999px;
    background: var(--accent-text);
    color: var(--on-accent);
    font-weight: 600;
  }
</style>
