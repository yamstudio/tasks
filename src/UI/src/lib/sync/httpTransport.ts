import { HttpFailure, type Transport } from './engine';
import type { SyncResponse } from './wire';

/**
 * POST /api/sync over fetch. A network failure or a timeout throws as it is (a TypeError or DOMException): the
 * outcome is unknown and the engine keeps everything. An HTTP error becomes an `HttpFailure` with its status.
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
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new HttpFailure(`The server answered ${response.status}.`, response.status);
      return (await response.json()) as SyncResponse;
    },
  };
}
