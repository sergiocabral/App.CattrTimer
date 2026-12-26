import { Cattr, signIn } from '../public/cattr.js';
import { Store } from '../public/store.js';
import { SECOND } from '../public/time.js';
import { Tracker } from '../public/tracker.js';

/** The part of localStorage that the app uses. */
export class MemoryStorage {
  #items = new Map();

  get length() {
    return this.#items.size;
  }

  key(index) {
    return [...this.#items.keys()][index] ?? null;
  }

  getItem(key) {
    return this.#items.get(key) ?? null;
  }

  setItem(key, value) {
    this.#items.set(key, value);
  }

  removeItem(key) {
    this.#items.delete(key);
  }
}

/** A clock that only moves when the test wants, starting at an hour of an ordinary day. */
export class Clock {
  constructor(hour = 10, minute = 0, second = 0) {
    this.zero = new Date(2026, 4, 12, hour, minute, second).getTime();
    this.time = this.zero;
    this.now = () => this.time;
  }

  pass(seconds) {
    this.time += seconds * SECOND;
  }
}

/** A lock like the one of the browser, for the windows that share a storage. */
export function windowLock() {
  let last = Promise.resolve();
  return (job) => {
    const turn = last.then(job);
    last = turn.catch(() => {});
    return turn;
  };
}

/** Another browser of the same person: its own memory, the same Cattr. */
export async function device(cattr, clock, storage = new MemoryStorage(), lock = undefined) {
  const session = await signIn(cattr.address, 'ana@example.org', 'secret');
  const store = new Store(storage, 'test');
  const tracker = new Tracker({ cattr: new Cattr(session), store, now: clock.now, lock });
  const events = [];
  tracker.addEventListener('denied', () => events.push('denied'));
  await tracker.load();
  return {
    tracker,
    store,
    storage,
    events,
    session,
    /** The ids of the running tasks. */
    get running() {
      return [...tracker.state().running.keys()].sort();
    },
    /** The seconds of today of a task. */
    seconds: (taskId) => tracker.state().seconds.get(taskId) ?? 0,
    get notices() {
      return store.list('notices').map(([, notice]) => notice);
    },
  };
}
