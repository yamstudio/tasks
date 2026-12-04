import { createStore, type AppState } from './data/store';
import { httpApi } from './data/httpApi';

export const store = createStore(httpApi);

/**
 * The store's latest state as a reactive value. The store hands out a fresh immutable snapshot on every change,
 * so `$state.raw` (no deep proxying) is the right container: components read `app.state` and re-render when it
 * is replaced.
 */
class AppView {
  state = $state.raw<AppState>(store.getState());

  constructor() {
    store.subscribe((snapshot) => {
      this.state = snapshot;
    });
  }
}

export const app = new AppView();
