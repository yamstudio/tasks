import { describe, expect, it } from 'vitest';

import { HttpFailure } from './engine';
import { createHttpTransport } from './httpTransport';
import type { SyncRequest, SyncResponse } from './wire';

const request: SyncRequest = { deviceId: 'aaaaaaaa-0000-0000-0000-000000000001', cursor: 4, ops: [] };
const response: SyncResponse = { schemaVersion: 1, results: [], changes: [], cursor: 4, hasMore: false };

describe('the HTTP transport', () => {
  it('posts the request as JSON and returns the answer', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const transport = createHttpTransport({
      fetch: (url, init) => {
        seen = { url: String(url), init: init! };
        return Promise.resolve(Response.json(response));
      },
    });

    expect(await transport.sync(request)).toEqual(response);
    expect(seen?.url).toBe('/api/sync');
    expect(seen?.init.method).toBe('POST');
    expect(JSON.parse(seen?.init.body as string)).toEqual(request);
  });

  it('turns an HTTP error into a failure carrying its status', async () => {
    const transport = createHttpTransport({
      fetch: () => Promise.resolve(new Response('nope', { status: 503 })),
    });

    await expect(transport.sync(request)).rejects.toMatchObject({ name: 'HttpFailure', status: 503 });
    await expect(transport.sync(request)).rejects.toBeInstanceOf(HttpFailure);
  });

  it('lets a network failure through as it is, so the engine treats the outcome as unknown', async () => {
    const transport = createHttpTransport({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });

    await expect(transport.sync(request)).rejects.toBeInstanceOf(TypeError);
  });

  it('gives up on a request that takes too long', async () => {
    const transport = createHttpTransport({
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) =>
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
        ),
    });

    await expect(transport.sync(request)).rejects.toBeDefined();
  });

  it('reports a redirect to the login page, or a web page instead of JSON, as a 401', async () => {
    const redirect = createHttpTransport({
      fetch: () =>
        Promise.resolve(Object.defineProperty(new Response(null), 'type', { value: 'opaqueredirect' })),
    });
    await expect(redirect.sync(request)).rejects.toMatchObject({ name: 'HttpFailure', status: 401 });

    const page = createHttpTransport({
      fetch: () =>
        Promise.resolve(new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } })),
    });
    await expect(page.sync(request)).rejects.toMatchObject({ name: 'HttpFailure', status: 401 });
  });

  it('does not follow redirects', async () => {
    let init: RequestInit | undefined;
    const transport = createHttpTransport({
      fetch: (_url, i) => ((init = i), Promise.resolve(Response.json(response))),
    });
    await transport.sync(request);
    expect(init?.redirect).toBe('manual');
  });
});
