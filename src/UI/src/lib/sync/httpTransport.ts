import { HttpFailure, type Transport } from './engine';
import type { SyncResponse } from './wire';

/**
 * POST /api/sync over fetch. A network failure or a timeout throws as it is (a TypeError or DOMException): the
 * outcome is unknown and the engine keeps everything. An HTTP error becomes an `HttpFailure` with its status.
 *
 * The host's sign-in (App Service authentication) answers an expired session with a redirect to the login page, not a
 * 401. Redirects are therefore not followed: a redirect, or a 200 that is a web page instead of JSON, is reported as
 * a 401 so the engine can say "sign in again" instead of retrying as if the network were down.
 */
export function createHttpTransport(
  options: { fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number } = {},
): Transport {
  const { baseUrl = '', timeoutMs = 20_000 } = options;
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  return {
    async sync(request) {
      const response = await doFetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400))
        throw new HttpFailure('The sign-in has expired.', 401);
      if (!response.ok) throw new HttpFailure(`The server answered ${response.status}.`, response.status);
      if (!(response.headers.get('content-type') ?? '').includes('json'))
        throw new HttpFailure('The server answered with a web page instead of data (signed out?).', 401);
      return (await response.json()) as SyncResponse;
    },
  };
}
