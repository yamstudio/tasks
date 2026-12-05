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
    left: 50%;
    top: calc(0.75rem + env(safe-area-inset-top));
    transform: translateX(-50%);
    z-index: 60;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: min(92vw, 32rem);
    padding: 0.5rem 0.6rem 0.5rem 1rem;
    border-radius: 999px;
    background: var(--text);
    color: var(--bg);
    box-shadow: var(--shadow);
  }
  button {
    padding: 0.35rem 0.9rem;
    border-radius: 999px;
    background: var(--accent-text);
    color: var(--on-accent);
    font-weight: 600;
  }
</style>
