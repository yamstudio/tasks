import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

export default {
  preprocess: vitePreprocess(),
  compilerOptions: {
    // Runes everywhere: `$state`, `$derived`, `$props`. The compiler then rejects legacy syntax.
    runes: true,
  },
};
