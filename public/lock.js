import { SECOND } from './time.js';

/** How long the turn of a window that closed in the middle of it holds the others. */
const TURN = 30 * SECOND;
/** What a window writes takes a moment to show up in the others. */
const MOMENT = 100;

/** Gives a function that runs a job while no other window of this browser does the same. */
export function windowLock(name, store) {
  if (!navigator.locks) return noteLock(store);
  return (job) => navigator.locks.request(name, job);
}

/** Pages without https do not have the locks of the browser. A note that says whose turn it is takes their place. */
export function noteLock(store) {
  const me = Math.random().toString(36).slice(2);
  const pause = () => new Promise((resolve) => setTimeout(resolve, MOMENT));
  const mine = () => store.get('turn')?.by === me;
  const take = () => store.set('turn', { by: me, until: Date.now() + TURN });
  const leave = () => mine() && store.set('turn');
  const taken = () => {
    // With the clock of the computer set back, a note could seem to be good for hours.
    const left = (store.get('turn')?.until ?? 0) - Date.now();
    return !mine() && left > 0 && left <= TURN;
  };
  globalThis.addEventListener?.('pagehide', leave);

  return async (job) => {
    do {
      while (taken()) await pause();
      take();
      await pause(); // If two windows wrote at once, both see now which note stayed.
    } while (!mine());
    const renewal = setInterval(take, TURN / 3);
    try {
      return await job();
    } finally {
      clearInterval(renewal);
      leave();
    }
  };
}
