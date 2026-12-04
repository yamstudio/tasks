import { describe, expect, it, vi } from 'vitest';

import { attachSyncTriggers } from './triggers';

function fakeEnvironment(visibility: 'visible' | 'hidden' = 'visible') {
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: visibility });
  let tick: () => void = () => {};
  return {
    window,
    document,
    fire: (target: EventTarget, type: string) => target.dispatchEvent(new Event(type)),
    environment: {
      window,
      document,
      setInterval: (fn: () => void) => {
        tick = fn;
        return 1;
      },
      clearInterval: vi.fn(),
    },
    tick: () => tick(),
  };
}

describe('sync triggers', () => {
  it('ask for a sync when the network returns, the window is focused, or the app becomes visible', () => {
    const engine = { syncNow: vi.fn() };
    const env = fakeEnvironment();
    attachSyncTriggers(engine, env.environment);

    env.fire(env.window, 'online');
    env.fire(env.window, 'focus');
    env.fire(env.document, 'visibilitychange');

    expect(engine.syncNow).toHaveBeenCalledTimes(3);
  });

  it('do not sync on a timer or a visibility change while the app is hidden', () => {
    const engine = { syncNow: vi.fn() };
    const env = fakeEnvironment('hidden');
    attachSyncTriggers(engine, env.environment);

    env.tick();
    env.fire(env.document, 'visibilitychange');

    expect(engine.syncNow).not.toHaveBeenCalled();
  });

  it('sync periodically while the app is open, and stop when detached', () => {
    const engine = { syncNow: vi.fn() };
    const env = fakeEnvironment();
    const detach = attachSyncTriggers(engine, env.environment);

    env.tick();
    expect(engine.syncNow).toHaveBeenCalledTimes(1);

    detach();
    env.fire(env.window, 'online');
    expect(engine.syncNow).toHaveBeenCalledTimes(1);
    expect(env.environment.clearInterval).toHaveBeenCalled();
  });
});
