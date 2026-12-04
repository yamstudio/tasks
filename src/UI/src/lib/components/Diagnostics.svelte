<script lang="ts">
  import { onMount } from 'svelte';

  import { app, runtime } from '../app.svelte';
  import { collectEnvironment, runCoreSmokeTest, type Environment, type SmokeResult } from '../diagnostics';
  import { describeSync } from '../syncLabel';

  let env = $state.raw<Environment | null>(null);
  let smoke = $state.raw<SmokeResult | null>(null);
  let copied = $state(false);

  const engine = runtime.engine;
  const sync = $derived(app.sync);
  const label = $derived(describeSync(sync, runtime.mode, Date.now()));

  onMount(() => {
    void collectEnvironment().then((result) => (env = result));
    if (runtime.core) smoke = runCoreSmokeTest(runtime.core);
  });

  const yesNo = (value: boolean | null) => (value === null ? 'unknown' : value ? 'yes' : 'no');

  const rows = $derived<[string, string][]>([
    [
      'Mode',
      runtime.mode === 'offline'
        ? 'Offline editing on'
        : `Online only (${runtime.problem ?? 'no reason recorded'})`,
    ],
    ['Sync', label.text],
    ['Changes waiting', String(sync?.pending ?? 0)],
    ['Last synced', sync?.lastSyncedAt ? new Date(sync.lastSyncedAt).toLocaleString() : 'never'],
    ['Last problem', sync?.problem ? `${sync.problem.kind}: ${sync.problem.message}` : 'none'],
    ['Core started in', runtime.wasmBootMs === null ? 'not loaded' : `${Math.round(runtime.wasmBootMs)} ms`],
    [
      'Core self-test',
      smoke
        ? `${smoke.ok ? 'passed' : 'FAILED'}: ${smoke.detail}${smoke.ok ? ` (${smoke.applyMicros} µs per edit)` : ''}`
        : 'not run',
    ],
    ['Installed app', env ? yesNo(env.installed) : '…'],
    ['Secure context (https)', env ? yesNo(env.secureContext) : '…'],
    ['IndexedDB', env ? yesNo(env.indexedDb) : '…'],
    ['Storage kept by browser', env ? yesNo(env.storagePersisted) : '…'],
    [
      'Storage used',
      env?.storageUsedKb == null ? 'unknown' : `${env.storageUsedKb} KB of ${env.storageQuotaMb ?? '?'} MB`,
    ],
    ['Service worker', env?.serviceWorker ?? '…'],
    ['Network', env ? (env.online ? 'online' : 'offline') : '…'],
    ['Browser', env?.userAgent ?? '…'],
  ]);

  async function copy() {
    await navigator.clipboard.writeText(rows.map(([k, v]) => `${k}: ${v}`).join('\n'));
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<section aria-label="Diagnostics">
  <h2 class="title">Diagnostics</h2>
  <p class="hint">
    What this device can do, for checking that offline editing works here. Nothing on this page leaves the
    device.
  </p>

  <dl class="card">
    {#each rows as [name, value] (name)}
      <div class="row">
        <dt>{name}</dt>
        <dd>{value}</dd>
      </div>
    {/each}
  </dl>

  <div class="actions">
    {#if sync?.problem?.kind === 'auth'}
      <!-- A full page load, so the host's sign-in can take over; pending changes are kept on this device. -->
      <a class="signin" href="/.auth/login/aad?post_login_redirect_uri=/">Sign in again</a>
    {/if}
    {#if engine}
      <button type="button" onclick={() => void engine.syncNow()}>Sync now</button>
    {/if}
    <button type="button" onclick={() => void copy()}>{copied ? 'Copied' : 'Copy report'}</button>
  </div>

  {#if engine && sync && sync.issues.length > 0}
    <h3>Changes the server refused</h3>
    <ul class="card issues">
      {#each sync.issues as issue (issue.op.opId)}
        <li>
          <div>
            <strong>{issue.op.kind} {issue.op.entity.toLowerCase()}</strong>
            <span class="detail">{issue.reason}{issue.detail ? `: ${issue.detail}` : ''}</span>
          </div>
          <div class="actions">
            <button type="button" onclick={() => engine.retryIssue(issue.op.opId)}>Send again</button>
            <button type="button" onclick={() => engine.dismissIssue(issue.op.opId)}>Dismiss</button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  section {
    padding: 0 1rem 2rem;
    max-width: 44rem;
  }
  .title {
    margin: 0.5rem 0;
  }
  .hint {
    color: var(--muted);
    margin: 0 0 1rem;
  }
  .card {
    margin: 0 0 1rem;
    padding: 0;
    background: var(--surface);
    border-radius: var(--radius);
    box-shadow: var(--shadow-card);
    overflow: hidden;
    list-style: none;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(8rem, 12rem) 1fr;
    gap: 0.75rem;
    padding: 0.65rem 1rem;
    border-bottom: 1px solid var(--separator);
  }
  .row:last-child {
    border-bottom: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    gap: 0.5rem;
    flex-wrap: wrap;
    margin-bottom: 1rem;
  }
  .actions button,
  .actions .signin {
    color: inherit;
    text-decoration: none;
    padding: 0.5rem 1rem;
    border-radius: 999px;
    background: var(--fill);
    font-weight: 600;
  }
  h3 {
    margin: 1rem 0 0.5rem;
  }
  .issues li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 0.65rem 1rem;
    border-bottom: 1px solid var(--separator);
  }
  .issues li:last-child {
    border-bottom: 0;
  }
  .detail {
    display: block;
    color: var(--muted);
    font-size: 0.85rem;
  }
  .issues .actions {
    margin: 0;
  }
</style>
