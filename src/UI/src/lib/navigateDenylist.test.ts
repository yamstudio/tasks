import { describe, expect, it } from 'vitest';
import { navigateFallbackDenylist } from './navigateDenylist';

const denied = (path: string) => navigateFallbackDenylist.some((re) => re.test(path));

describe('navigateFallbackDenylist', () => {
  it('leaves the sign-in and the return from Entra to the network', () => {
    expect(denied('/signin')).toBe(true);
    expect(denied('/signin-oidc')).toBe(true);
  });

  it('leaves the API to the network', () => {
    expect(denied('/api/sync')).toBe(true);
  });

  it('still serves the app shell for app routes', () => {
    expect(denied('/')).toBe(false);
    expect(denied('/list/abc')).toBe(false);
  });
});
