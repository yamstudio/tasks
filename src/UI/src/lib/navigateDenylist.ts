/**
 * Navigations the service worker must leave to the network instead of answering with the cached app shell.
 * `/api` is the sync engine's traffic. `/signin` (and `/signin-oidc`, the return from Entra) is the app's own sign-in: if the worker
 * answered "Sign in" with the app shell, the page would just reload and stay signed out.
 */
export const navigateFallbackDenylist: RegExp[] = [/^\/api\//, /^\/signin/];
