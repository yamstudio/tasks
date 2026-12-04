import type { Core } from './sync/core';
import type { WireOp } from './sync/wire';

export interface Environment {
  secureContext: boolean;
  /** Running as an installed app (Home Screen), not in a browser tab. */
  installed: boolean;
  indexedDb: boolean;
  /** Whether the browser promised not to evict this origin's storage; null if it cannot say. */
  storagePersisted: boolean | null;
  storageUsedKb: number | null;
  storageQuotaMb: number | null;
  serviceWorker: 'controlling' | 'registered' | 'none' | 'unsupported';
  online: boolean;
  userAgent: string;
}

/** The parts of the browser the probes read, so tests can supply fakes. */
export interface BrowserLike {
  isSecureContext: boolean;
  matchMedia?: (query: string) => { matches: boolean };
  indexedDB?: unknown;
  navigator: {
    userAgent: string;
    onLine: boolean;
    standalone?: boolean;
    storage?: {
      persisted?: () => Promise<boolean>;
      estimate?: () => Promise<{ usage?: number; quota?: number }>;
    };
    serviceWorker?: { controller: unknown; getRegistration: () => Promise<unknown> };
  };
}

export async function collectEnvironment(
  browser: BrowserLike = globalThis as unknown as BrowserLike,
): Promise<Environment> {
  const { navigator } = browser;
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
  let serviceWorker: Environment['serviceWorker'] = 'unsupported';
  if (navigator.serviceWorker) {
    serviceWorker = navigator.serviceWorker.controller
      ? 'controlling'
      : (await navigator.serviceWorker.getRegistration().catch(() => undefined))
        ? 'registered'
        : 'none';
  }
  return {
    secureContext: browser.isSecureContext,
    installed:
      browser.matchMedia?.('(display-mode: standalone)').matches === true || navigator.standalone === true,
    indexedDb: browser.indexedDB !== undefined,
    storagePersisted: (await navigator.storage?.persisted?.().catch(() => undefined)) ?? null,
    storageUsedKb: estimate?.usage === undefined ? null : Math.round(estimate.usage / 1024),
    storageQuotaMb: estimate?.quota === undefined ? null : Math.round(estimate.quota / 1024 / 1024),
    serviceWorker,
    online: navigator.onLine,
    userAgent: navigator.userAgent,
  };
}

export interface SmokeResult {
  ok: boolean;
  detail: string;
  /** Average time of one `apply`, in microseconds. */
  applyMicros: number;
}

/**
 * Runs a few operations through the core and checks the answers: the create is applied and trimmed, an older edit
 * loses to a newer one, a delete hides, a bad edit is refused. If this passes on a device, the core works there.
 */
export function runCoreSmokeTest(core: Core, now: () => number = () => performance.now()): SmokeResult {
  const device = 'dddddddd-0000-0000-0000-000000000001';
  const entityId = 'eeeeeeee-0000-0000-0000-000000000001';
  const wall = 1_800_000_000_000;
  const op = (n: number, rest: Partial<WireOp>): WireOp => ({
    opId: `cccccccc-0000-0000-0000-${String(n).padStart(12, '0')}`,
    deviceId: device,
    clock: core.tick('', device, wall + n * 1000),
    baseSeq: 0,
    kind: 'Set',
    entity: 'List',
    entityId,
    ...rest,
  });
  try {
    const created = core.apply(
      null,
      op(1, { kind: 'Create', values: { Name: { t: 'text', v: '  Errands ' } } }),
      wall + 10_000,
    );
    if (
      created.status !== 'Applied' ||
      created.state?.fields.Name?.t !== 'text' ||
      created.state.fields.Name.v !== 'Errands'
    ) {
      return {
        ok: false,
        detail: `create gave ${created.status}/${created.reason}, name ${JSON.stringify(created.state?.fields.Name)}`,
        applyMicros: 0,
      };
    }
    const newer = core.apply(
      created.state,
      op(3, { field: 'Name', value: { t: 'text', v: 'Chores' } }),
      wall + 10_000,
    );
    const older = core.apply(
      newer.state,
      op(2, { field: 'Name', value: { t: 'text', v: 'Stale' } }),
      wall + 10_000,
    );
    if (older.status !== 'Unchanged')
      return { ok: false, detail: `an older edit was ${older.status}, not Unchanged`, applyMicros: 0 };
    const refused = core.apply(
      newer.state,
      op(4, { field: 'Name', value: { t: 'text', v: '   ' } }),
      wall + 10_000,
    );
    if (refused.status !== 'Rejected')
      return { ok: false, detail: `an empty name was ${refused.status}`, applyMicros: 0 };
    const deleted = core.apply(newer.state, op(5, { kind: 'Delete' }), wall + 10_000);
    if (!deleted.state?.deleted)
      return { ok: false, detail: 'a delete did not mark the entity deleted', applyMicros: 0 };

    const runs = 200;
    const started = now();
    for (let i = 0; i < runs; i++)
      core.apply(newer.state, op(6, { field: 'Name', value: { t: 'text', v: `Name ${i}` } }), wall + 10_000);
    const applyMicros = Math.round(((now() - started) / runs) * 1000);
    return { ok: true, detail: 'create, newer-wins, refusal and delete all behaved', applyMicros };
  } catch (error) {
    return {
      ok: false,
      detail: `threw: ${error instanceof Error ? error.message : String(error)}`,
      applyMicros: 0,
    };
  }
}
