import { describe, expect, it } from 'vitest';
import { navigateFallbackDenylist } from './navigateDenylist';

const denied = (path: string) => navigateFallbackDenylist.some((re) => re.test(path));

describe('navigateFallbackDenylist', () => {
  it('leaves the host sign-in and sign-out to the network', () => {
    expect(denied('/.auth/login/aad')).toBe(true);
    expect(denied('/.auth/login/aad/callback')).toBe(true);
    expect(denied('/.auth/logout')).toBe(true);
  });

  it('leaves the API to the network', () => {
    expect(denied('/api/sync')).toBe(true);
  });

  it('still serves the app shell for app routes', () => {
    expect(denied('/')).toBe(false);
    expect(denied('/list/abc')).toBe(false);
  });
});
