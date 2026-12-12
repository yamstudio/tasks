<script lang="ts">
  import Icon from './Icon.svelte';

  let { message, ondismiss }: { message: string | null; ondismiss: () => void } = $props();
</script>

{#if message}
  <div class="banner" role="alert">
    <span>{message}</span>
    <button type="button" class="icon" aria-label="Dismiss" onclick={ondismiss}>
      <Icon name="close" size={18} />
    </button>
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
    bottom: calc(1rem + env(safe-area-inset-bottom));
    z-index: 50;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    max-width: min(92vw, 32rem);
    padding: 0.6rem 0.75rem 0.6rem 1rem;
    border-radius: 0.75rem;
    background: var(--danger);
    color: var(--on-danger);
    box-shadow: var(--shadow);
  }
  button {
    flex: none;
    color: inherit;
  }
</style>
