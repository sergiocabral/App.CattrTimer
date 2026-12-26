import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteLock } from '../public/lock.js';
import { Store } from '../public/store.js';
import { MemoryStorage } from './helpers.js';

/** The windows of a browser, on a page without https, with a clock that only moves when the test wants. */
function setup(t, windows = 3) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: Date.UTC(2026, 4, 12) });
  const storage = new MemoryStorage();
  return {
    storage,
    locks: Array.from({ length: windows }, () => noteLock(new Store(storage, 'test'))),
    /** Each step also lets the promises that were waiting go on. */
    async pass(milliseconds) {
      for (let left = milliseconds; left > 0; left -= 50) {
        t.mock.timers.tick(50);
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
      }
    },
  };
}

test('the windows run their jobs one at a time, and none is left behind', async (t) => {
  const { storage, locks, pass } = setup(t);
  let inside = 0;
  const done = [];
  for (const [index, lock] of locks.entries()) {
    const job = async () => {
      inside += 1;
      assert.equal(inside, 1);
      await new Promise((resolve) => setTimeout(resolve, 300));
      inside -= 1;
      done.push(index);
    };
    lock(job).then(() => lock(job));
  }
  await pass(6000);
  assert.deepEqual(done.toSorted(), [0, 0, 1, 1, 2, 2]);
  assert.equal(storage.length, 0, 'nothing is left in the memory');
});

test('a failure gives the turn back and reaches who asked', async (t) => {
  const { locks, pass } = setup(t);
  const failed = assert.rejects(
    locks[0](async () => {
      throw new Error('no connection');
    }),
    /no connection/,
  );
  await pass(200);
  await failed;
  const second = locks[1](async () => 'done');
  await pass(200);
  assert.equal(await second, 'done');
});

test('a long job keeps its turn, and a window that is gone loses it', async (t) => {
  const { storage, locks, pass } = setup(t);
  let finish;
  locks[0](() => new Promise((resolve) => (finish = resolve)));
  let ran = false;
  locks[1](async () => (ran = true));
  await pass(120_000);
  assert.equal(ran, false);
  finish();
  await pass(500);
  assert.equal(ran, true);

  // Written by a window that closed in the middle of its turn.
  new Store(storage, 'test').set('turn', { by: 'gone', until: Date.now() + 30_000 });
  const next = locks[2](async () => 'done');
  await pass(29_000);
  assert.equal(new Store(storage, 'test').get('turn').by, 'gone');
  await pass(2000);
  assert.equal(await next, 'done');

  // The clock of the computer went back an hour in between.
  new Store(storage, 'test').set('turn', { by: 'gone', until: Date.now() + 3_600_000 });
  const last = locks[2](async () => 'done');
  await pass(500);
  assert.equal(await last, 'done');
});
