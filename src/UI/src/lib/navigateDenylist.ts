/**
 * Navigations the service worker must leave to the network instead of answering with the cached app shell.
 * `/api` is the sync engine's traffic. `/.auth` is the host's sign-in (App Service authentication): if the worker
 * answered "Sign in" with the app shell, the page would just reload and stay signed out.
 */
export const navigateFallbackDenylist: RegExp[] = [/^\/api\//, /^\/\.auth\//];
