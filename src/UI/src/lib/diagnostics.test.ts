import { describe, expect, it } from 'vitest';

import { collectEnvironment, runCoreSmokeTest, type BrowserLike } from './diagnostics';
import { testCore } from './sync/testSupport';

const browser = (
  overrides: Partial<BrowserLike> = {},
  navigator: Partial<BrowserLike['navigator']> = {},
): BrowserLike => ({
  isSecureContext: true,
  indexedDB: {},
  matchMedia: () => ({ matches: false }),
  navigator: { userAgent: 'TestBrowser/1', onLine: true, ...navigator },
  ...overrides,
});

describe('collectEnvironment', () => {
  it('reads the install state, storage promises and the service worker', async () => {
    const env = await collectEnvironment(
      browser(
        { matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }) },
        {
          storage: {
            persisted: () => Promise.resolve(true),
            estimate: () => Promise.resolve({ usage: 2048, quota: 5 * 1024 * 1024 * 1024 }),
          },
          serviceWorker: { controller: {}, getRegistration: () => Promise.resolve({}) },
        },
      ),
    );

    expect(env).toMatchObject({
      secureContext: true,
      installed: true,
      indexedDb: true,
      storagePersisted: true,
      storageUsedKb: 2,
      storageQuotaMb: 5120,
      serviceWorker: 'controlling',
      online: true,
    });
  });

  it('recognises an iOS Home Screen app by navigator.standalone', async () => {
    expect((await collectEnvironment(browser({}, { standalone: true }))).installed).toBe(true);
  });

  it('reports what a bare browser cannot do instead of failing', async () => {
    const env = await collectEnvironment(
      browser({ isSecureContext: false, indexedDB: undefined, matchMedia: undefined }),
    );

    expect(env).toMatchObject({
      secureContext: false,
      indexedDb: false,
      installed: false,
      storagePersisted: null,
      storageUsedKb: null,
      serviceWorker: 'unsupported',
    });
  });

  it('tells a registered-but-not-yet-controlling worker from none', async () => {
    const sw = (registration: unknown) => ({
      serviceWorker: { controller: null, getRegistration: () => Promise.resolve(registration) },
    });
    expect((await collectEnvironment(browser({}, sw({})))).serviceWorker).toBe('registered');
    expect((await collectEnvironment(browser({}, sw(undefined)))).serviceWorker).toBe('none');
  });
});

describe('runCoreSmokeTest', () => {
  it('passes for a core that follows the rules, and times it', () => {
    const result = runCoreSmokeTest(testCore);

    expect(result.ok).toBe(true);
    expect(result.applyMicros).toBeGreaterThanOrEqual(0);
  });

  it('fails clearly for a core that gets a rule wrong', () => {
    const lastWriterIsFirst = {
      ...testCore,
      apply: (...args: Parameters<typeof testCore.apply>) => ({
        ...testCore.apply(...args),
        status: 'Applied' as const,
      }),
    };

    const result = runCoreSmokeTest(lastWriterIsFirst);

    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/older edit/);
  });

  it('reports a core that throws', () => {
    const broken = {
      ...testCore,
      apply: () => {
        throw new Error('boom');
      },
    };

    expect(runCoreSmokeTest(broken)).toMatchObject({ ok: false, detail: 'threw: boom' });
  });
});
