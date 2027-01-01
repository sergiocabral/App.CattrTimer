import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { SECOND, startOfDay } from '../public/time.js';
import { startCattr } from './cattr-server.js';
import { Clock, MemoryStorage, device, windowLock } from './helpers.js';

async function setup(t, options, clock = new Clock()) {
  const cattr = await startCattr(options);
  t.after(() => cattr.close());
  return { cattr, clock, browser: await device(cattr, clock) };
}

test('a task counts from the click, and its hours reach Cattr when it stops', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const started = browser.tracker.start(1);
  assert.deepEqual(browser.running, [1], 'it does not wait for the server');
  await started;
  assert.deepEqual(cattr.history(clock.zero), [[1, -2, -1]], 'the mark is the second before the start');
  clock.pass(90);
  assert.equal(browser.seconds(1), 90);
  const stopped = browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.seconds(1)], [[], 90]);
  await stopped;
  assert.deepEqual([browser.running, browser.seconds(1)], [[], 90]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 90]]);
});

test('several tasks run together, and each one stops alone or with the others', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  for (const task of [1, 2, 3]) {
    await browser.tracker.start(task);
    clock.pass(60);
  }
  assert.deepEqual(browser.running, [1, 2, 3]);
  assert.equal(browser.tracker.simultaneous, true);
  await browser.tracker.stop([2]);
  clock.pass(30);
  await browser.tracker.stop(browser.running);
  assert.deepEqual(cattr.history(clock.zero), [
    [2, 60, 180],
    [1, 0, 210],
    [3, 120, 210],
  ]);
  assert.equal(browser.tracker.state().total, 120 + 210 + 90);
});

test('on a server that runs one task at a time, starting one stops the other', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.start(2);
  assert.deepEqual(browser.running, [2]);
  assert.equal(browser.tracker.simultaneous, false);
  clock.pass(60);
  await browser.tracker.stop([2]);
  assert.deepEqual(cattr.history(clock.zero), [
    [1, 0, 57],
    [2, 60, 120],
  ]);
  assert.deepEqual(browser.notices, []);
});

test('two devices that click together leave one task on such a server', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  const phone = await device(cattr, clock);
  await Promise.all([browser.tracker.start(1), phone.tracker.start(2)]);
  clock.pass(60);
  await Promise.all([browser.tracker.sync(), phone.tracker.sync()]);
  assert.equal(browser.running.length, 1);
  assert.deepEqual(phone.running, browser.running);
});

test('many clicks at once take few requests', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  cattr.requests.length = 0;
  await Promise.all([2, 3, 4, 5].map((task) => browser.tracker.start(task)));
  assert.equal(browser.running.length, 5);
  assert.ok(cattr.requests.length <= 12, `starting four took ${cattr.requests.length} requests`);
  clock.pass(60);
  cattr.requests.length = 0;
  await browser.tracker.stop(browser.running);
  assert.equal(cattr.history(clock.zero).length, 5);
  assert.ok(cattr.requests.length <= 20, `stopping five took ${cattr.requests.length} requests`);
});

for (const simultaneous of [true, false]) {
  test(`the server check stores nothing (${simultaneous ? 'several' : 'one'} at a time)`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous });
    assert.equal(browser.tracker.simultaneous, undefined, 'without records there is nothing to ask about');
    await browser.tracker.start(1);
    clock.pass(60);
    await browser.tracker.stop([1]);
    const before = cattr.records.length;
    const again = await device(cattr, clock);
    assert.equal(again.tracker.simultaneous, simultaneous);
    assert.equal(cattr.records.length, before);
  });
}

test('the record of the task itself does not confuse the server check', async (t) => {
  const { clock, browser } = await setup(t);
  await browser.tracker.start(2);
  clock.pass(60);
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.stop([2]);
  clock.pass(60);
  // The mark of task 1 is inside the record of task 2.
  await browser.tracker.start(2);
  assert.deepEqual(browser.running, [1, 2]);
});

test('the hours of a task that crosses midnight go to each day', async (t) => {
  const { cattr, clock, browser } = await setup(t, {}, new Clock(23, 50));
  await browser.tracker.start(1);
  clock.pass(20 * 60);
  assert.equal(browser.seconds(1), 600, 'the screen shows the time of today');
  await browser.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero), [
    [1, 600, 1200],
    [1, 0, 599],
  ]);
  assert.equal(browser.seconds(1), 600);
});

test('a task starts again right after it stops', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.stop([1]);
  await browser.tracker.start(1);
  assert.deepEqual(browser.running, [1]);
  clock.pass(63);
  await browser.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero), [
    [1, 0, 60],
    [1, 63, 123],
  ]);
});

test('clicks in a hurry are all worth it', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  browser.tracker.start(1);
  clock.pass(1);
  browser.tracker.stop([1]);
  clock.pass(1);
  browser.tracker.start(1);
  clock.pass(1);
  await browser.tracker.stop([1]);
  assert.deepEqual(browser.running, []);
  assert.equal((await cattr.history(clock.zero)).filter(([, from]) => from < 0).length, 0, 'no mark is left');
});

test('what one device does shows up in the other', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  await browser.tracker.start(1);
  clock.pass(60);
  await phone.tracker.sync();
  assert.deepEqual(phone.running, [1]);
  assert.equal(phone.seconds(1), 60);
  assert.equal(browser.tracker.state().running.get(1).own, true);
  assert.equal(phone.tracker.state().running.get(1).own, false, 'only who started it looks after it');
  await phone.tracker.stop([1]);
  await browser.tracker.sync();
  assert.deepEqual(browser.running, []);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

test('the windows of a browser always show the same', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const window = await device(cattr, clock, browser.storage);
  await browser.tracker.start(1);
  assert.deepEqual(window.running, [1]);
  clock.pass(60);
  assert.equal(window.seconds(1), 60);
  assert.equal(window.tracker.simultaneous, true);
  await window.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.seconds(1)], [[], 60]);
});

test('a slow reading of one window does not hide what another one started', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const window = await device(cattr, clock, browser.storage);
  const [asked, late] = [Promise.withResolvers(), Promise.withResolvers()];
  cattr.hold = (path) => {
    if (path !== 'time-intervals/list') return undefined;
    asked.resolve();
    return late.promise;
  };
  const reading = window.tracker.sync();
  await asked.promise;
  cattr.hold = () => undefined;
  clock.pass(1);
  await browser.tracker.start(1);
  late.resolve();
  await reading;
  assert.deepEqual([browser.running, window.running], [[1], [1]]);
  const reopened = await device(cattr, clock, browser.storage);
  assert.deepEqual(reopened.running, [1]);
});

test('with the clock of the computer set back, the app goes on reading', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  clock.pass(3600);
  await browser.tracker.sync();
  clock.pass(-3600);
  await phone.tracker.start(1);
  await browser.tracker.sync();
  assert.deepEqual(browser.running, [1]);
});

test('two devices that start the same task make one run', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  await browser.tracker.start(1);
  clock.pass(5);
  await phone.tracker.start(1);
  clock.pass(55);
  assert.equal(phone.seconds(1), 60, 'the first click counts');
  await phone.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

test('two devices that stop the same task do not count twice', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  await browser.tracker.start(1);
  await phone.tracker.sync();
  clock.pass(60);
  await Promise.all([browser.tracker.stop([1]), phone.tracker.stop([1])]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

for (const simultaneous of [true, false]) {
  const kind = simultaneous ? 'several' : 'one';
  test(`a stop cut short halfway is finished by another device (${kind} at a time)`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous });
    const phone = await device(cattr, clock);
    await browser.tracker.start(1);
    clock.pass(3600);
    // The computer goes to sleep with the hours stored and the mark still there.
    cattr.trouble = (path) => (path === 'time-intervals/remove' ? 'drop' : undefined);
    await browser.tracker.stop([1]);
    cattr.trouble = () => undefined;
    clock.pass(600);
    await phone.tracker.sync();
    assert.deepEqual([phone.running, phone.seconds(1)], [[], 3600], 'the hours do not count twice');
    await phone.tracker.start(1);
    clock.pass(60);
    await phone.tracker.sync();
    assert.deepEqual([phone.running, phone.seconds(1)], [[1], 3660], 'it starts again');
    await browser.tracker.sync();
    assert.deepEqual([browser.running, browser.seconds(1)], [[1], 3660], 'the old stop does not end it');
    await phone.tracker.stop([1]);
    assert.deepEqual(cattr.history(clock.zero), [
      [1, 0, 3600],
      [1, 4200, 4260],
    ]);
  });
}

test('a stop cut short between two days loses none of them', async (t) => {
  const { cattr, clock, browser } = await setup(t, {}, new Clock(23, 50));
  const phone = await device(cattr, clock);
  await browser.tracker.start(1);
  clock.pass(20 * 60);
  let stored = 0;
  cattr.trouble = (path) => (path === 'time-intervals/create' && stored++ ? 'drop' : undefined);
  await browser.tracker.stop([1]);
  cattr.trouble = () => undefined;
  await phone.tracker.sync();
  await browser.tracker.sync();
  assert.deepEqual(
    cattr.history(clock.zero).toSorted((a, b) => a[1] - b[1]),
    [
      [1, 0, 599],
      [1, 600, 1200],
    ],
  );
  await phone.tracker.sync();
  assert.deepEqual([phone.running, phone.seconds(1)], [[], 600]);
});

for (const later of [0, 30]) {
  test(`Cattr storing the same time twice does not count it twice (${later} s later)`, async (t) => {
    const { cattr, clock, browser } = await setup(t);
    const phone = await device(cattr, clock);
    await browser.tracker.start(1);
    await phone.tracker.sync();
    clock.pass(60);
    cattr.trouble = () => 'race';
    await Promise.all([browser.tracker.stop([1]), phone.tracker.stop([1], clock.time + later * 1000)]);
    const history = cattr.history(clock.zero).toSorted((a, b) => a[1] - b[1]);
    if (later)
      assert.ok(
        [
          [[1, 0, 90]],
          [
            [1, 0, 60],
            [1, 61, 90],
          ],
        ].some((one) => isDeepStrictEqual(one, history)),
      );
    else assert.deepEqual(history, [[1, 0, 60]]);
  });
}

test('a mark that another device removes at the same moment is not a problem', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  // Cattr finds the record when it checks the request and no longer when it goes for it.
  cattr.trouble = (path) => {
    if (path !== 'time-intervals/remove') return undefined;
    cattr.records[0].removed = true;
    return [404, 'page_not_found'];
  };
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.notices], [[], []]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

test('a task started by a device with the clock ahead can be stopped', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const ahead = new Clock(10, 5);
  const phone = await device(cattr, ahead);
  await phone.tracker.start(1);
  await browser.tracker.sync();
  assert.deepEqual([browser.running, browser.seconds(1)], [[1], 0]);
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, cattr.history(clock.zero)], [[], []]);
});

for (const trouble of ['drop', 'lose']) {
  for (const path of [
    'time-intervals/create',
    'time-intervals/remove',
    'time-intervals/list',
    'time/tasks',
  ]) {
    test(`the hours are right after a failure (${trouble} ${path})`, async (t) => {
      const { cattr, clock, browser } = await setup(t);
      const failOnce = () => {
        let failed = false;
        cattr.trouble = (asked) => {
          if (failed || asked !== path) return undefined;
          failed = true;
          return trouble;
        };
      };
      failOnce();
      await browser.tracker.start(1);
      await browser.tracker.sync();
      clock.pass(60);
      assert.deepEqual([browser.running, browser.seconds(1)], [[1], 60]);
      failOnce();
      await browser.tracker.stop([1]);
      clock.pass(60);
      await browser.tracker.sync();
      assert.equal(browser.tracker.online, true);
      assert.deepEqual([browser.running, browser.seconds(1)], [[], 60]);
      assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
      assert.deepEqual(browser.notices, []);
    });
  }
}

test('a click without connection keeps its time, even if the app closes', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  cattr.trouble = () => 'drop';
  clock.pass(60);
  await browser.tracker.stop([1]);
  await browser.tracker.start(2);
  assert.equal(browser.tracker.online, false);
  assert.equal(browser.tracker.waiting, 2);
  assert.deepEqual([browser.running, browser.seconds(1)], [[2], 60]);

  clock.pass(3600);
  cattr.trouble = () => undefined;
  const reopened = await device(cattr, clock, browser.storage);
  assert.equal(reopened.tracker.waiting, 0);
  assert.deepEqual([reopened.running, reopened.seconds(1), reopened.seconds(2)], [[2], 60, 3600]);
  assert.equal(reopened.tracker.state().running.get(2).own, true);
});

test('the app opens without connection with what it knew', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  cattr.trouble = (path) => (path === 'auth/login' ? undefined : 'drop');
  clock.pass(60);
  const reopened = await device(cattr, clock, browser.storage);
  assert.equal(reopened.tracker.online, false);
  assert.equal(reopened.tracker.tasks.length, 5);
  assert.deepEqual([reopened.running, reopened.seconds(1)], [[1], 60]);
});

test('an old stop does not end what another device started later', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  await browser.tracker.start(1);
  await phone.tracker.sync();
  clock.pass(60);
  await phone.tracker.stop([1]);
  clock.pass(60);
  // This browser lost the connection, still shows the task and stops it, before the phone starts it again.
  cattr.trouble = () => 'drop';
  await browser.tracker.stop([1]);
  cattr.trouble = () => undefined;
  clock.pass(60);
  await phone.tracker.start(1);
  await browser.tracker.sync();
  assert.deepEqual(browser.running, [1]);
  assert.equal(browser.tracker.state().running.get(1).startedAt, clock.now());
});

test('a busy server is asked again', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  cattr.trouble = () => 429;
  await browser.tracker.start(1);
  assert.deepEqual([browser.tracker.online, browser.tracker.waiting], [false, 1]);
  cattr.trouble = () => undefined;
  await browser.tracker.sync();
  assert.deepEqual([browser.tracker.online, cattr.history(clock.zero)], [true, [[1, -2, -1]]]);
});

test('a failure of the server is tried again right away', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  let failures = 0;
  cattr.trouble = (path) => (path === 'time-intervals/create' && (failures += 1) <= 2 ? 500 : undefined);
  await browser.tracker.start(1);
  assert.deepEqual([browser.tracker.online, browser.tracker.waiting, browser.running], [true, 0, [1]]);
  cattr.trouble = (path) => (path === 'time-intervals/create' ? 500 : undefined);
  clock.pass(60);
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.tracker.online, browser.tracker.waiting, browser.running], [false, 1, []]);
  cattr.trouble = () => undefined;
  await browser.tracker.sync();
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

test('without access, the clicks wait for the next sign-in', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  cattr.tokens.clear();
  await browser.tracker.start(1);
  assert.deepEqual(browser.events, ['denied']);
  assert.equal(browser.tracker.waiting, 1);
  clock.pass(60);
  const again = await device(cattr, clock, browser.storage);
  assert.deepEqual([again.running, again.seconds(1), again.tracker.waiting], [[1], 60, 0]);
});

test('the time that another task already has is told to the person', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  const at = (seconds) => clock.zero + seconds * SECOND;
  cattr.records.push({ id: 99, task_id: 3, user_id: 2, from: at(60), to: at(120) });
  clock.pass(300);
  await browser.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero), [
    [3, 60, 120],
    [1, 121, 300],
    [1, 0, 59],
  ]);
  assert.deepEqual(browser.notices, [{ type: 'overlap', taskId: 1, from: at(60), to: at(120) }]);
});

test('hours of the same task from another program are not counted twice', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  const at = (seconds) => clock.zero + seconds * SECOND;
  cattr.records.push({ id: 98, task_id: 1, user_id: 2, from: at(60), to: at(120) });
  cattr.records.push({ id: 99, task_id: 3, user_id: 2, from: at(100), to: at(200) });
  clock.pass(300);
  await browser.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero).slice(2), [
    [1, 121, 300],
    [1, 0, 59],
  ]);
  assert.deepEqual(browser.notices, []);
});

test('a refusal is shown, and the next clicks go on', async (t) => {
  const { cattr, browser } = await setup(t);
  cattr.tasks.find(({ id }) => id === 1).id = 1001;
  browser.tracker.start(1);
  await browser.tracker.start(2);
  assert.deepEqual(browser.running, [2]);
  const [notice] = browser.notices;
  assert.deepEqual(
    [notice.type, notice.click, notice.taskId, notice.reason],
    ['refused', 'start', 1, 'The selected task id is invalid.'],
  );
});

test('a task that Cattr refuses to record goes on running', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  cattr.trouble = (path) => (path === 'time-intervals/create' ? 403 : undefined);
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.notices.length], [[1], 1]);
  cattr.trouble = () => undefined;
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, cattr.history(clock.zero)], [[], [[1, 0, 60]]]);
});

test('with one task at a time, a record that Cattr refuses does not hold the tasks that come after', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  clock.pass(600);
  // The person is not in that project anymore.
  cattr.trouble = (path, body) =>
    path === 'time-intervals/create' && body.task_id === 1 ? [403, 'authorization.forbidden'] : undefined;
  await browser.tracker.start(2);
  const refused = {
    type: 'refused',
    click: 'stop',
    taskId: 1,
    code: 'authorization.forbidden',
    reason: 'Trouble',
  };
  assert.deepEqual([browser.running, browser.notices], [[1, 2], [refused]]);
  clock.pass(600);
  await browser.tracker.start(3);
  assert.deepEqual([browser.running, browser.notices], [[1, 3], [refused]]);
  clock.pass(600);
  await browser.tracker.stop([1, 3]);
  await browser.tracker.drop(1);
  assert.deepEqual([browser.running, browser.notices], [[], []]);
  assert.deepEqual(cattr.history(clock.zero), [
    [2, 600, 1197],
    [3, 1200, 1800],
  ]);
});

test('a task closed in the panel while it runs keeps its name and stops', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  cattr.tasks.find(({ id }) => id === 1).open = false;
  clock.pass(60);
  await browser.tracker.load();
  assert.equal(browser.tracker.tasks.length, 4);
  assert.equal(browser.tracker.state().running.get(1).name, 'Review the checkout flow');
  await browser.tracker.stop([1]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 60]]);
});

test('a server with the wrong time zone starts nothing', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  cattr.shift = 3 * 3600 * SECOND;
  await browser.tracker.start(1);
  assert.deepEqual([browser.running, cattr.history(clock.zero)], [[], []]);
  assert.equal(browser.notices[0].code, 'time-zone');
});

test('a run whose mark is deleted in the panel is told, and can come back', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  const both = () => Promise.all([browser.tracker.sync(), phone.tracker.sync()]);
  await browser.tracker.start(1);
  clock.pass(3600);
  await both();
  cattr.records[0].removed = true;
  clock.pass(10);
  await both();
  const notices = [{ type: 'deleted', taskId: 1, at: clock.zero }];
  assert.deepEqual([browser.running, browser.notices, phone.notices], [[], notices, notices]);
  await browser.tracker.start(1, clock.zero);
  clock.pass(10);
  await both();
  assert.deepEqual([browser.notices, phone.notices], [[], []]);
  assert.deepEqual([phone.running, phone.seconds(1)], [[1], 3620]);
});

test('the time is not lost without a word if the task is stopped before the app sees that its mark is gone', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(3600);
  await browser.tracker.sync();
  cattr.records[0].removed = true;
  await browser.tracker.stop([1]);
  assert.deepEqual(
    [browser.running, browser.notices],
    [[], [{ type: 'deleted', taskId: 1, at: clock.zero }]],
  );
  await browser.tracker.start(1, clock.zero);
  await browser.tracker.stop([1]);
  assert.deepEqual([cattr.history(clock.zero), browser.notices], [[[1, 0, 3600]], []]);
});

test('a phone that slept since the start also finds out that the mark is gone', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  cattr.records[0].removed = true;
  clock.pass(3 * 3600);
  await browser.tracker.sync();
  assert.deepEqual(
    [browser.running, browser.notices],
    [[], [{ type: 'deleted', taskId: 1, at: clock.zero }]],
  );
});

for (const simultaneous of [true, false]) {
  const kind = simultaneous ? 'several' : 'one';
  test(`a run that ended in any other way is not taken for a deleted one (${kind} at a time)`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous });
    const phone = await device(cattr, clock);
    const wait = async (seconds) => {
      clock.pass(seconds);
      await Promise.all([browser.tracker.sync(), phone.tracker.sync()]);
    };
    await browser.tracker.start(1);
    await wait(600);
    await browser.tracker.start(2);
    await wait(600);
    await phone.tracker.stop([1, 2]);
    await wait(10);
    // A click by mistake, undone at once.
    await browser.tracker.start(3);
    await phone.tracker.sync();
    await browser.tracker.stop([3]);
    await wait(10);
    // A day later nobody remembers it, and the records may have changed in the panel.
    await browser.tracker.start(4);
    await wait(600);
    cattr.records.at(-1).removed = true;
    await wait(24 * 3600);
    assert.deepEqual([browser.running, browser.notices, phone.notices], [[], [], []]);
    await browser.tracker.start(5);
    await wait(600);
    await browser.tracker.drop(5);
    assert.deepEqual([browser.running, browser.notices], [[], []]);
  });
}

test('the marks of the official client are not running tasks', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const second = { task_id: 1, user_id: 2, from: clock.zero - 2000, to: clock.zero - 1000 };
  cattr.records.push({ ...second, id: 1, activity_fill: 100, mouse_fill: 100, keyboard_fill: 100 });
  cattr.records.push({ ...second, id: 2, to: clock.zero, mouse_fill: 100, keyboard_fill: 100 });
  await browser.tracker.sync();
  assert.deepEqual(browser.running, []);
});

test('the total of the day has the records of any program and not the marks', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const today = startOfDay(clock.zero);
  cattr.records.push({ id: 1, task_id: 4, user_id: 2, from: today, to: today + 600 * SECOND });
  cattr.records.push({ id: 2, task_id: 4, user_id: 3, from: today, to: today + 600 * SECOND });
  cattr.records.push({ id: 3, task_id: 4, user_id: 2, from: today - 600 * SECOND, to: today - SECOND });
  await browser.tracker.start(1);
  await browser.tracker.start(2);
  clock.pass(10);
  await browser.tracker.sync();
  assert.deepEqual([browser.seconds(4), browser.seconds(1), browser.tracker.state().total], [600, 10, 620]);
});

test('a new task shows up at once, and can start right away', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  assert.deepEqual(await tracker.loadProjects(), [
    { id: 1, name: 'Website' },
    { id: 2, name: 'Internal tools' },
  ]);
  const task = { name: 'Answer the customer', projectId: 1, project: 'Website' };
  const { id, reused } = await tracker.create({ ...task, description: '' });
  assert.equal(reused, false);
  assert.deepEqual(
    tracker.tasks.find((one) => one.id === id),
    { ...task, id },
  );
  await tracker.start(id);
  clock.pass(60);
  await tracker.stop([id]);
  assert.deepEqual(cattr.history(clock.zero), [[id, 0, 60]]);
  await tracker.load();
  assert.equal(tracker.tasks.length, 6, 'the list of Cattr has it too');
});

for (const [trouble, what] of [
  ['lose', 'the answer gets lost'],
  [500, 'Cattr fails'],
]) {
  test(`a task is not created twice when ${what}`, async (t) => {
    const { cattr, browser } = await setup(t);
    const task = { name: 'Answer the customer', projectId: 1, project: 'Website' };
    const same = () => cattr.tasks.filter(({ name }) => name === task.name).length;
    let times = 1;
    cattr.trouble = (path) => (path === 'tasks/create' && times-- > 0 ? trouble : undefined);
    if (trouble === 'lose') await browser.tracker.create(task);
    else {
      await assert.rejects(browser.tracker.create(task), { kind: 'failed' });
      assert.equal(same(), 0, 'nothing was stored, and the person hears of it');
      await browser.tracker.create(task);
    }
    assert.equal(same(), 1);
    await browser.tracker.create(task);
    assert.equal(same(), 1, 'the one that exists is enough');
  });
}

test('a refusal to create a task is told, and an access that ended too', async (t) => {
  const { cattr, browser } = await setup(t);
  const task = { name: 'Answer the customer', projectId: 1, project: 'Website' };
  cattr.closedProjects = [1];
  await assert.rejects(browser.tracker.create(task), { kind: 'refused', code: 'authorization.forbidden' });
  assert.deepEqual(browser.events, []);
  cattr.tokens.clear();
  await assert.rejects(browser.tracker.create(task), { kind: 'denied' });
  assert.deepEqual(browser.events, ['denied']);
});

test('a task closes, and opens again as it was', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  const task = tracker.tasks.find(({ id }) => id === 2);
  Object.assign(cattr.tasks[1], { priority: 3, due: '2031-05-20', description: 'Kept' });
  const status = await tracker.close(task);
  assert.equal(status, 1);
  assert.equal(
    tracker.tasks.some(({ id }) => id === 2),
    false,
    'the list does not wait for the next reading',
  );
  assert.equal(tracker.others.length, 0, 'without time today, the list of today does not have it either');
  const { open, priority, due, description } = cattr.tasks[1];
  assert.deepEqual([open, priority, due, description], [false, 3, '2031-05-20', 'Kept']);
  assert.deepEqual((await tracker.closed()).tasks[0], { ...task, closed: true });

  await tracker.reopen(task, status);
  assert.deepEqual(tracker.tasks.at(-1), task);
  assert.deepEqual(
    [cattr.tasks[1].open, cattr.tasks[1].priority, cattr.tasks[1].due],
    [true, 3, '2031-05-20'],
  );
  await tracker.load();
  assert.equal(tracker.tasks.length, 5);
});

test('a running task closes and stops, and its time is recorded', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const task = tracker.tasks.find(({ id }) => id === 1);
  await tracker.start(1);
  await tracker.start(2);
  clock.pass(90);
  await tracker.close(task);
  assert.deepEqual(browser.running, [2], 'it stops at once');
  assert.equal(cattr.tasks[0].open, false);
  await tracker.sync();
  assert.deepEqual(
    cattr.history(clock.zero).filter(([id]) => id === 1),
    [[1, 0, 90]],
  );
  assert.deepEqual(tracker.others, [task], 'with time today, the list of today still has it');
  assert.equal(browser.seconds(1), 90);
});

test('a task that Cattr refuses to stop closes, and the refusal is told as always', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const task = tracker.tasks.find(({ id }) => id === 1);
  await tracker.start(1);
  clock.pass(60);
  cattr.trouble = (path, body) => (path === 'time-intervals/create' && !body.mouse_fill ? 403 : undefined);
  await tracker.close(task);
  await tracker.sync();
  assert.deepEqual([browser.running, cattr.tasks[0].open], [[1], false]);
  assert.deepEqual(
    browser.notices.map(({ type, click, taskId }) => [type, click, taskId]),
    [['refused', 'stop', 1]],
  );
  const { name, project } = tracker.state().running.get(1);
  assert.deepEqual(
    [name, project],
    [task.name, task.project],
    'and the run still has its name on the screen',
  );
});

test('without an answer from Cattr, a task does not close and goes on as it was', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const task = tracker.tasks.find(({ id }) => id === 1);
  await tracker.start(1);
  clock.pass(60);
  cattr.trouble = (path) => (path.startsWith('tasks/') ? 'drop' : undefined);
  await assert.rejects(tracker.close(task), { kind: 'offline' });
  assert.deepEqual([browser.running, tracker.waiting, cattr.tasks[0].open], [[1], 0, true]);
  assert.ok(tracker.tasks.some(({ id }) => id === 1));
  cattr.trouble = (path) => (path === 'tasks/edit' ? 500 : undefined);
  await assert.rejects(tracker.close(task), { kind: 'failed' });
  assert.deepEqual([browser.running, cattr.tasks[0].open], [[1], true]);
});

test('a list that was on its way does not bring back a task that closed, nor take away one that opened', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  const [first, second] = tracker.tasks;
  // The list leaves Cattr, and only arrives after the changes.
  let release;
  const held = new Promise((resolve) => (release = resolve));
  cattr.hold = (path) => (path === 'tasks/list' ? held : undefined);
  const loading = tracker.load();
  await new Promise((resolve) => setTimeout(resolve, 20));
  cattr.hold = () => undefined;
  await tracker.close(first);
  await tracker.edit(second, { name: 'Another name' });
  const closed = { id: 6, name: 'Old closed task', project: 'Internal tools', projectId: 2 };
  await tracker.reopen(closed);
  release();
  await loading;
  await new Promise((resolve) => setTimeout(resolve, 0));
  const names = tracker.tasks.map(({ id, name }) => [id, name]);
  assert.equal(
    names.some(([id]) => id === first.id),
    false,
  );
  assert.deepEqual(
    names.filter(([id]) => id === second.id || id === 6),
    [
      [second.id, 'Another name'],
      [6, 'Old closed task'],
    ],
  );
  await tracker.load();
  assert.equal(tracker.tasks.length, 5, 'and the next list agrees');
});

test('a refusal to close, to open again or to change a task is told', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  cattr.managers = [];
  await tracker.load();
  const task = tracker.tasks.find(({ id }) => id === 1);
  assert.equal(task.locked, true);
  const forbidden = { kind: 'refused', code: 'authorization.forbidden' };
  await assert.rejects(tracker.close(task), forbidden);
  await assert.rejects(tracker.edit(task, { name: 'Other' }), forbidden);
  const [closed] = (await tracker.closed()).tasks;
  assert.deepEqual([closed.id, closed.locked, closed.closed], [6, true, true]);
  await assert.rejects(tracker.reopen(closed), forbidden);
  assert.deepEqual([tracker.tasks.length, cattr.tasks[0].open, cattr.tasks[5].open], [5, true, false]);
  cattr.managers = [2];
  cattr.statuses = cattr.statuses.filter(({ active }) => active);
  await assert.rejects(tracker.close(task), { kind: 'refused', code: 'no-closed-status' });
  cattr.tasks.splice(0, 1);
  await assert.rejects(tracker.edit(task, { name: 'Other' }), { kind: 'refused', code: 'task-gone' });
  assert.deepEqual(browser.events, []);
  cattr.tokens.clear();
  await assert.rejects(tracker.closed(), { kind: 'denied' });
  assert.deepEqual(browser.events, ['denied']);
});

test('the name, the project and the description of a task change, and the rest of it stays', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const task = tracker.tasks.find(({ id }) => id === 1);
  Object.assign(cattr.tasks[0], { priority: 3, due: '2031-05-20', description: 'Kept' });
  assert.deepEqual(await tracker.describe(1), { ...task, description: 'Kept' });
  const renamed = await tracker.edit(task, { name: 'Review the whole checkout' });
  assert.deepEqual(renamed, { ...task, name: 'Review the whole checkout' });
  assert.deepEqual(tracker.tasks[0], renamed);
  const moved = await tracker.edit(renamed, {
    projectId: 2,
    project: 'Internal tools',
    description: 'Other',
  });
  assert.deepEqual(tracker.tasks[0], { ...renamed, projectId: 2, project: 'Internal tools' });
  const { name, project, priority, due, description, open, users } = cattr.tasks[0];
  assert.deepEqual(
    [name, project, priority, due, description, open, users],
    ['Review the whole checkout', 2, 3, '2031-05-20', 'Other', true, [2]],
  );
  await assert.rejects(tracker.edit(moved, { projectId: 9, project: 'Nowhere' }), { kind: 'refused' });
  assert.deepEqual(tracker.tasks[0], moved);
  // A closed task with time today is in the other list, and changes there.
  await tracker.start(1);
  clock.pass(60);
  await tracker.close(moved);
  await tracker.edit(moved, { name: 'Checkout' });
  assert.deepEqual(tracker.others, [{ ...moved, name: 'Checkout' }]);
});

test('a new task with the name of a closed one of the project opens that one again', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  const count = () => cattr.tasks.length;
  const twin = { name: '  old CLOSED  task ', projectId: 2, project: 'Internal tools' };
  assert.deepEqual(await tracker.create(twin), { id: 6, reused: true });
  assert.deepEqual([count(), cattr.tasks[5].open], [6, true]);
  assert.deepEqual(tracker.tasks.at(-1), {
    id: 6,
    name: 'Old closed task',
    project: 'Internal tools',
    projectId: 2,
  });
  assert.deepEqual(
    await tracker.create(twin),
    { id: 6, reused: false },
    'and now it is an open one with that name',
  );

  // In another project it is another task.
  await tracker.close(tracker.tasks.at(-1));
  const other = await tracker.create({ ...twin, name: 'Old closed task', projectId: 1, project: 'Website' });
  assert.deepEqual([other, count(), cattr.tasks[5].open], [{ id: 7, reused: false }, 7, false]);

  // Who may not open it again gets a new one, as before.
  cattr.managers = [];
  assert.deepEqual(await tracker.create({ ...twin, name: 'Old closed task' }), { id: 8, reused: false });
  assert.deepEqual([count(), cattr.tasks[5].open], [8, false]);
});

test('a task with time today keeps its name after it is closed in the panel', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.stop([1]);
  cattr.tasks.find(({ id }) => id === 1).open = false;
  await browser.tracker.load();
  const closed = { id: 1, name: 'Review the checkout flow', project: 'Website', projectId: 1 };
  assert.deepEqual(browser.tracker.others, [closed]);
  const asked = () => cattr.requests.filter(({ body }) => body.where?.id).length;
  assert.equal(asked(), 1);
  await browser.tracker.load();
  assert.equal(asked(), 1, 'one question is enough');

  // A name that Cattr does not give is not a reason to stop reading the rest.
  cattr.trouble = (path, body) => (body.where?.id ? 422 : undefined);
  const today = startOfDay(clock.zero);
  cattr.records.push({ id: 50, task_id: 6, user_id: 2, from: today, to: today + 60 * SECOND });
  await browser.tracker.sync();
  assert.deepEqual([browser.tracker.online, browser.tracker.others[1].name], [true, '#6']);
  clock.pass(24 * 3600);
  await browser.tracker.sync();
  assert.deepEqual(browser.tracker.others, [], 'another day, another list');
});

test('the last use of a task comes from its records, from the clicks and from what other devices run', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const used = (taskId) => {
    const time = tracker.state().used.get(taskId);
    return time === undefined ? undefined : (time - clock.zero) / SECOND;
  };
  const day = 24 * 3600;
  const from = (seconds) => clock.zero + seconds * SECOND;
  cattr.records.push({ id: 90, task_id: 2, user_id: 2, from: from(-3 * day), to: from(-3 * day + 60) });
  // It was added by hand, after the other one.
  cattr.records.push({ id: 91, task_id: 2, user_id: 2, from: from(-9 * day), to: from(-9 * day + 60) });
  cattr.records.push({ id: 92, task_id: 6, user_id: 2, from: from(-20 * 3600), to: from(-19 * 3600) });
  await tracker.load();
  assert.deepEqual([used(1), used(2), used(6)], [undefined, -3 * day + 60, -19 * 3600]);
  const closed = { id: 6, name: 'Old closed task', project: 'Internal tools', projectId: 2 };
  assert.deepEqual(tracker.others, [closed], 'a closed task of the last day still has a name');

  const started = tracker.start(1);
  clock.pass(30);
  assert.equal(used(1), 30, 'it is in use while it runs');
  await started;
  const stopped = tracker.stop([1]);
  clock.pass(30);
  assert.equal(used(1), 30);
  await stopped;
  assert.equal(used(1), 30, 'the click left, and the moment stays');
  const phone = await device(cattr, clock);
  await phone.tracker.start(3);
  await tracker.sync();
  clock.pass(60);
  await phone.tracker.stop([3]);
  await tracker.sync();
  assert.equal(used(3), 60, 'since the last time that it was seen running');
  await tracker.load();
  assert.equal(used(3), 120);

  // What was deleted in the panel was not a use.
  for (const record of cattr.records) if (record.task_id === 2) record.removed = true;
  clock.pass(1);
  await tracker.load();
  assert.equal(used(2), undefined);
  clock.pass(6 * 3600);
  await tracker.load();
  assert.deepEqual(tracker.others, [], 'one day later it is not recent anymore');
});

test('a note goes to the end of the description that Cattr has by then, and can be undone', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  const [task, other] = cattr.tasks;
  Object.assign(task, { description: 'Before', priority: 3, due: '2031-05-20' });
  const undo = await tracker.note({ id: 1 }, 'One\nTwo');
  assert.equal(task.description, 'Before\n- 2026-05-12: One\n- 2026-05-12: Two');
  task.description += '\n- 2026-05-12: From the phone';
  await undo();
  assert.equal(task.description, 'Before\n- 2026-05-12: From the phone');
  assert.deepEqual([task.priority, task.due], [3, '2031-05-20'], 'the rest of the task stays');

  await (
    await tracker.note({ id: 2 }, 'One')
  )();
  assert.equal(other.description, '<p><br></p>', 'Cattr does not take the description away');
  cattr.managers = [];
  await assert.rejects(tracker.note({ id: 1 }, 'No'), { code: 'authorization.forbidden' });
});

test('a note whose answer got lost is there only once', async (t) => {
  const { cattr, browser } = await setup(t);
  let lost = false;
  cattr.trouble = (path) => (path === 'tasks/edit' && !lost ? ((lost = true), 'lose') : undefined);
  await assert.rejects(browser.tracker.note({ id: 1 }, 'One'), { kind: 'offline' });
  const undo = await browser.tracker.note({ id: 1 }, 'One', true);
  assert.equal(cattr.tasks[0].description, '- 2026-05-12: One');
  await browser.tracker.note({ id: 1 }, 'One');
  assert.equal(
    cattr.tasks[0].description,
    '- 2026-05-12: One\n- 2026-05-12: One',
    'the person may repeat it',
  );
  await undo();
  assert.equal(cattr.tasks[0].description, '- 2026-05-12: One');
});

test('time by hand goes in around what the task already has, and comes out again', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const at = (minutes) => clock.zero + minutes * 60 * SECOND;
  cattr.records.push({ id: 90, task_id: 1, user_id: 2, from: at(-60), to: at(-50) });
  cattr.records.push({ id: 91, task_id: 2, user_id: 2, from: at(-90), to: at(-30) });
  await tracker.load();
  const before = cattr.history(clock.zero);
  const undo = await tracker.addTime(1, [{ from: at(-70), to: at(-40) }]);
  await tracker.sync();
  assert.deepEqual(cattr.history(clock.zero).slice(2), [
    [1, -50 * 60 + 1, -40 * 60],
    [1, -70 * 60, -60 * 60 - 1],
  ]);
  const hand = cattr.records.filter((record) => record.is_manual && !record.removed);
  assert.equal(hand.length, 2, 'the panel tells it from the time that someone counted');
  assert.equal(browser.seconds(1), 30 * 60 - 2, 'it shows right away');
  await undo();
  await tracker.sync();
  assert.deepEqual(cattr.history(clock.zero), before);
  assert.equal(browser.seconds(1), 10 * 60);

  // Across midnight, each day has its piece.
  const midnight = startOfDay(clock.zero);
  await tracker.addTime(3, [{ from: midnight - 600 * SECOND, to: midnight + 600 * SECOND }]);
  const pieces = cattr.history(midnight).filter(([task]) => task === 3);
  assert.deepEqual(pieces, [
    [3, 0, 600],
    [3, -600, -1],
  ]);
  cattr.byHand = [];
  await assert.rejects(tracker.addTime(3, [{ from: at(-20), to: at(-10) }]), {
    code: 'authorization.forbidden',
  });
});

test('time by hand goes in whole or not at all', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const at = (minutes) => clock.zero + minutes * 60 * SECOND;
  const pieces = [-60, -40, -20].map((start) => ({ from: at(start), to: at(start + 10) }));
  let stored = 0;
  cattr.trouble = (path) => (path === 'time-intervals/create' && ++stored === 3 ? 500 : undefined);
  await assert.rejects(browser.tracker.addTime(1, pieces), { kind: 'failed' });
  assert.deepEqual(cattr.history(clock.zero), []);
  cattr.trouble = () => undefined;
  await browser.tracker.addTime(1, pieces);
  assert.equal(cattr.history(clock.zero).length, 3);
});

for (const knows of [true, false]) {
  test(`time by hand does not end a run of the task (that the device ${knows ? 'knows' : 'does not know'})`, async (t) => {
    const { cattr, clock, browser } = await setup(t);
    const phone = await device(cattr, clock);
    await browser.tracker.start(1);
    clock.pass(600);
    if (knows) await phone.tracker.sync();
    // The person chose the last half hour in a window that was open since before the start.
    await phone.tracker.addTime(1, [{ from: clock.time - 1800 * SECOND, to: clock.time }]);
    for (const { tracker, running } of [browser, phone]) {
      await tracker.sync();
      assert.deepEqual(running, [1]);
    }
    clock.pass(300);
    await browser.tracker.stop([1]);
    const pieces = cattr.history(clock.zero).sort(([, a], [, b]) => a - b);
    const run = knows
      ? [[1, 0, 900]]
      : [
          [1, 0, 600],
          [1, 601, 900],
        ];
    assert.deepEqual(pieces, [[1, -1200, -3], ...run]);
  });
}

test('time by hand waits for the clicks that Cattr does not have yet', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  await tracker.start(1);
  clock.pass(3600);
  cattr.trouble = () => 'drop';
  await tracker.stop([1]);
  clock.pass(600);
  const pieces = [{ from: clock.time - 1800 * SECOND, to: clock.time }];
  await assert.rejects(tracker.taken(pieces[0].from, clock.time), { kind: 'offline' });
  await assert.rejects(tracker.addTime(1, pieces), { kind: 'offline' });
  cattr.trouble = () => undefined;
  const undo = await tracker.addTime(1, pieces);
  assert.deepEqual(cattr.history(clock.zero), [
    [1, 0, 3600],
    [1, 3601, 4200],
  ]);
  await undo();
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 3600]], 'the time that ran stays');
});

test('what the person already has in a day comes with the names of the tasks', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const at = (minutes) => clock.zero + minutes * 60 * SECOND;
  cattr.records.push({ id: 90, task_id: 6, user_id: 2, from: at(-3000), to: at(-2990) });
  cattr.records.push({ id: 91, task_id: 1, user_id: 2, from: at(-2995), to: at(-2980) });
  cattr.records.push({ id: 92, task_id: 1, user_id: 3, from: at(-2995), to: at(-2980) });
  const taken = async (from, to) =>
    (await tracker.taken(at(from), at(to))).map(({ name, project, from: start, to: end }) => [
      name,
      project,
      (start - clock.zero) / 60_000,
      (end - clock.zero) / 60_000,
    ]);
  assert.deepEqual(await taken(-3010, -2970), [
    ['Old closed task', 'Internal tools', -3000, -2990],
    ['Review the checkout flow', 'Website', -2995, -2980],
  ]);
  await tracker.start(2);
  clock.pass(600);
  const running = (await taken(-5, 15)).filter(([, , from, to]) => to - from > 1);
  assert.deepEqual(running, [['Write the API tests', 'Website', 0, Infinity]], 'it goes on');
  assert.deepEqual(await taken(-20, -10), []);
  cattr.trouble = () => 'drop';
  await assert.rejects(tracker.taken(at(0), at(1)), { kind: 'offline' });
});

test('the hours of a period come with their tasks, and what is running goes until now', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const { tracker } = browser;
  const at = (minutes) => clock.zero + minutes * 60 * SECOND;
  cattr.tasks[5].description = '- 2026-05-11: Once more';
  cattr.records.push({ id: 90, task_id: 6, user_id: 2, from: at(-3000), to: at(-2990) });
  cattr.records.push({ id: 91, task_id: 6, user_id: 3, from: at(-3000), to: at(-2990) });
  const worked = async (from, to) => {
    const { records, tasks, at: until } = await tracker.worked(at(from), at(to));
    const pieces = records.filter((record) => record.to - record.from > SECOND);
    return {
      records: pieces.map(({ taskId, from: start, to: end }) => [
        taskId,
        (start - clock.zero) / 60_000,
        (end - clock.zero) / 60_000,
      ]),
      tasks: tasks.map(({ name, project, description }) => [name, project, description]),
      until: (until - clock.zero) / 60_000,
    };
  };
  const closed = ['Old closed task', 'Internal tools', '- 2026-05-11: Once more'];
  assert.deepEqual(await worked(-3010, -2000), { records: [[6, -3000, -2990]], tasks: [closed], until: 0 });
  assert.deepEqual(await worked(-2000, -1000), { records: [], tasks: [], until: 0 });
  assert.deepEqual(await worked(-2990, -2000), { records: [], tasks: [], until: 0 }, 'it ended there');

  await tracker.start(2);
  clock.pass(600);
  const running = [['Write the API tests', 'Website', '']];
  assert.deepEqual(await worked(-5, 1000), { records: [[2, 0, 10]], tasks: running, until: 10 });
  assert.deepEqual((await worked(-5, 0)).records, [], 'it began there');
});

test('a task that another device stops in the middle of a report counts once', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(600);
  cattr.trouble = (path, body) => {
    if (path !== 'time-intervals/list' || !body.where.end_at) return;
    cattr.trouble = () => undefined;
    cattr.records.push({ id: 90, task_id: 1, user_id: 2, from: clock.zero, to: clock.time });
  };
  const { records } = await browser.tracker.worked(clock.zero - 60 * SECOND, clock.time + 60 * SECOND);
  const times = records.filter(({ from, to }) => to - from > SECOND);
  assert.deepEqual(
    times.map(({ from, to }) => [from, to]),
    [[clock.zero, clock.time]],
  );
});

test('without an answer, or with a click on its way, there is no report', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const worked = () => browser.tracker.worked(clock.zero - 60 * SECOND, clock.time + 60 * SECOND);
  cattr.trouble = (path) => (path === 'time-intervals/create' ? 500 : undefined);
  await browser.tracker.start(1);
  await assert.rejects(worked(), { kind: 'offline' });
  cattr.trouble = () => 'drop';
  await assert.rejects(worked(), { kind: 'offline' });
  cattr.trouble = () => undefined;
  assert.ok((await worked()).records.length);
});

test('on a server with one task at a time, the time by hand leaves the other task alone', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  const at = (minutes) => clock.zero + minutes * 60 * SECOND;
  cattr.records.push({ id: 91, task_id: 2, user_id: 2, from: at(-50), to: at(-40) });
  const undo = await browser.tracker.addTime(1, [{ from: at(-60), to: at(-30) }]);
  assert.deepEqual(cattr.history(clock.zero).slice(1), [
    [1, -40 * 60 + 1, -30 * 60],
    [1, -60 * 60, -50 * 60 - 1],
  ]);
  assert.deepEqual(browser.notices, [{ type: 'overlap', taskId: 1, from: at(-50), to: at(-40) }]);
  await undo();
  assert.equal(cattr.history(clock.zero).length, 1);
});

test('the projects come with their groups, and without them too', async (t) => {
  const { cattr, browser } = await setup(t);
  const { tracker } = browser;
  assert.deepEqual([tracker.projects.length, tracker.groups], [2, []]);
  cattr.groups = [
    { id: 1, name: 'Customers' },
    { id: 2, name: 'Abroad', parent: 1 },
  ];
  cattr.groupOf = { 2: 2 };
  await tracker.load();
  assert.deepEqual(tracker.groups, cattr.groups);
  assert.deepEqual(tracker.projects, [
    { id: 1, name: 'Website' },
    { id: 2, name: 'Internal tools', group: 2 },
  ]);
  // Without an answer there are the ones from before, and who may not see the groups has the projects.
  cattr.trouble = (path) => (path === 'project-groups/list' ? 500 : undefined);
  assert.equal(await tracker.load(), true);
  assert.equal(tracker.groups.length, 2);
  cattr.trouble = (path) => (path === 'project-groups/list' ? 403 : undefined);
  await tracker.load();
  assert.deepEqual([tracker.projects.length, tracker.groups], [2, []]);
});

const isMark = (path, body) => path === 'time-intervals/create' && Boolean(body.mouse_fill);
const isRecord = (path, body) => path === 'time-intervals/create' && !body.mouse_fill && body.task_id !== 0;

for (const [what, trouble] of [
  ['the answer got lost', (path, body) => (isMark(path, body) ? 'lose' : undefined)],
  ['the reading after it failed', (path) => (path === 'time/tasks' ? 'drop' : undefined)],
]) {
  test(`a start that reached Cattr is not given again when ${what} and the app closed`, async (t) => {
    const { cattr, clock, browser: phone } = await setup(t);
    const computer = await device(cattr, clock);
    cattr.trouble = trouble;
    await phone.tracker.start(1);
    cattr.trouble = () => undefined;
    clock.pass(1800);
    await computer.tracker.sync();
    await computer.tracker.stop([1]);
    clock.pass(5 * 3600);
    const again = await device(cattr, clock, phone.storage);
    await computer.tracker.sync();
    assert.deepEqual([again.running, computer.running, again.tracker.waiting], [[], [], 0]);
    assert.deepEqual(cattr.history(clock.zero), [[1, 0, 1800]]);
    assert.equal(again.seconds(1), 1800);
  });
}

test('a click without connection still goes hours later', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.stop([1]);
  clock.pass(60);
  cattr.trouble = () => 'drop';
  await browser.tracker.start(1);
  await browser.tracker.sync();
  cattr.trouble = () => undefined;
  clock.pass(3600);
  const again = await device(cattr, clock, browser.storage);
  assert.deepEqual([again.running, again.seconds(1)], [[1], 60 + 3600]);
});

const once = (when, trouble) => {
  let times = 1;
  return (path, body) => (when(path, body) && times-- > 0 ? trouble : undefined);
};
for (const [what, trouble] of [
  ['the answer to the mark gets lost', once(isMark, 'lose')],
  ['the check of the server fails', once((path, body) => body.task_id === 0, 'drop')],
  ['the stop of the other task fails', once(isRecord, 'drop')],
  ['the answer to that stop gets lost', once(isRecord, 'lose')],
]) {
  test(`on a server that runs one task at a time, a start is finished even if ${what}`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous: false });
    const { tracker } = browser;
    await tracker.start(1);
    clock.pass(600);
    cattr.trouble = trouble;
    await tracker.start(2);
    await tracker.sync();
    assert.deepEqual([browser.running, tracker.simultaneous], [[2], false]);
    clock.pass(60);
    await tracker.stop([2]);
    assert.deepEqual(cattr.history(clock.zero), [
      [1, 0, 597],
      [2, 600, 660],
    ]);
    assert.deepEqual(browser.notices, []);
  });
}

test('a start whose answer got lost leaves one mark, which belongs to this browser', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  await browser.tracker.stop([1]);
  // The record is where the mark would be, and the start moves a few seconds.
  cattr.trouble = (path, body) => (isMark(path, body) && !taken(cattr, body) ? 'lose' : undefined);
  await browser.tracker.start(1);
  cattr.trouble = () => undefined;
  await browser.tracker.sync();
  assert.equal(cattr.history(clock.zero).length, 2);
  assert.equal(browser.tracker.state().running.get(1).own, true);
});

for (const [moment, request] of [
  ['before the app looks for its record', 2],
  ['before the next try', 3],
  ['before a try some seconds later', 5],
]) {
  test(`a start that Cattr does late leaves one mark, which belongs to this browser (${moment})`, async (t) => {
    const { cattr, clock, browser } = await setup(t);
    await browser.tracker.start(1);
    clock.pass(60);
    await browser.tracker.stop([1]);
    // The record is where the mark would be. The first try to put it a few seconds later is the one that takes long.
    let late;
    let count = 0;
    cattr.trouble = (path, body) => {
      if (!late && isMark(path, body) && !taken(cattr, body)) {
        late = { ...body, id: 9, from: Date.parse(body.start_at), to: Date.parse(body.end_at) };
        return 'drop';
      }
      if (late && ++count === request) cattr.records.push(late);
      return undefined;
    };
    await browser.tracker.start(1);
    await browser.tracker.sync();
    assert.deepEqual(cattr.history(clock.zero), [
      [1, 0, 60],
      [1, 61, 62],
    ]);
    assert.equal(browser.tracker.state().running.get(1)?.own, true);
  });
}

test('a task that this browser started is its own, even if another device had started it before', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  const phone = await device(cattr, clock);
  cattr.trouble = () => 'drop';
  await phone.tracker.start(1);
  cattr.trouble = () => undefined;
  clock.pass(300);
  await browser.tracker.start(1);
  await phone.tracker.sync();
  await browser.tracker.sync();
  const { startedAt, own } = browser.tracker.state().running.get(1);
  assert.deepEqual([startedAt, own], [clock.zero, true]);
});

const taken = (cattr, body) =>
  cattr.records.some(
    ({ removed, from, to }) => !removed && from <= Date.parse(body.end_at) && to >= Date.parse(body.start_at),
  );

test('one window does not repeat what another one has already delivered', async (t) => {
  const cattr = await startCattr();
  t.after(() => cattr.close());
  const clock = new Clock();
  const [storage, lock] = [new MemoryStorage(), windowLock()];
  const [a, b] = [await device(cattr, clock, storage, lock), await device(cattr, clock, storage, lock)];
  // The first window delivers a start and a stop, and its reading takes long.
  let release;
  cattr.hold = (path) => path === 'time/tasks' && new Promise((resolve) => (release = resolve));
  a.tracker.start(1);
  clock.pass(60);
  const stopped = a.tracker.stop([1]);
  while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
  cattr.hold = () => undefined;
  cattr.requests.length = 0;
  await b.tracker.sync();
  const written = cattr.requests.filter(({ path }) => /create|remove/.test(path));
  assert.deepEqual(written, []);
  release();
  await stopped;
  assert.deepEqual([a.running, b.running, cattr.history(clock.zero)], [[], [], [[1, 0, 60]]]);
  assert.equal(a.store.list('outbox').length, 0);
});

test('a click that Cattr cannot handle does not hold the ones of other tasks for long', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  cattr.trouble = (path, body) => (isMark(path, body) && body.task_id === 1 ? 500 : undefined);
  await Promise.all([browser.tracker.start(1), browser.tracker.start(2)]);
  assert.deepEqual([cattr.records, browser.tracker.waiting], [[], 2], 'the order matters at first');
  await browser.tracker.sync();
  assert.deepEqual(cattr.history(clock.zero), [[2, -2, -1]]);
  assert.deepEqual([browser.tracker.waiting, browser.tracker.online, browser.running], [1, false, [1, 2]]);
  cattr.trouble = () => undefined;
  await browser.tracker.sync();
  assert.deepEqual([browser.tracker.waiting, browser.tracker.online, browser.running], [0, true, [1, 2]]);
});

test('a run that Cattr refuses to record can be dropped, and is refused only once on the screen', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(60);
  cattr.trouble = (path, body) => (isRecord(path, body) ? [403, 'authorization.forbidden'] : undefined);
  await browser.tracker.stop([1]);
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.notices.length], [[1], 1]);
  const dropped = browser.tracker.drop(1);
  assert.deepEqual([browser.running, browser.seconds(1)], [[], 0], 'its time does not count anymore');
  await dropped;
  assert.deepEqual([browser.running, cattr.history(clock.zero)], [[], []]);
});

test('an old reading does not tell whether the server accepts tasks at the same time', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  await browser.tracker.start(2);
  assert.equal(browser.tracker.simultaneous, false);
  // Another device stops the task, and this one opens without being able to read it.
  const other = await device(cattr, clock);
  clock.pass(60);
  await other.tracker.stop([2]);
  clock.pass(3600);
  cattr.trouble = (path) => (path === 'time/tasks' ? 'drop' : undefined);
  const again = await device(cattr, clock, browser.storage);
  assert.deepEqual([again.tracker.simultaneous, again.tracker.online], [false, false]);
});

test('a reload finds out that the server accepts tasks at the same time from now on', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  assert.equal(browser.tracker.simultaneous, false);
  cattr.simultaneous = true;
  clock.pass(60);
  await browser.tracker.load();
  assert.equal(browser.tracker.simultaneous, true);
  await browser.tracker.start(2);
  assert.deepEqual(browser.running, [1, 2]);
});

test('a list that did not come is told, even if the rest did', async (t) => {
  const { cattr, browser } = await setup(t);
  cattr.trouble = (path) => (path === 'tasks/list' ? 500 : undefined);
  assert.equal(await browser.tracker.load(), false);
  assert.equal(browser.tracker.online, false);
  cattr.trouble = () => undefined;
  assert.equal(await browser.tracker.load(), true);
  assert.equal(browser.tracker.online, true);
});

test('a user who was deactivated leaves, and the clicks stay', async (t) => {
  const { cattr, browser } = await setup(t);
  cattr.trouble = () => [403, 'authorization.user_disabled'];
  await browser.tracker.start(1);
  assert.deepEqual([browser.events, browser.tracker.waiting, browser.notices], [['denied'], 1, []]);
});

/** Plays clicks as `[seconds since the last one, task]`, each one after the delivery of the one before. */
async function play(browser, clock, clicks) {
  for (const [gap, task] of clicks) {
    clock.pass(gap);
    if (browser.running.includes(task)) await browser.tracker.stop([task]);
    else await browser.tracker.start(task);
  }
}

for (const [what, clicks, left] of [
  [
    'right after a stop',
    [
      [0, 1],
      [60, 1],
      [2, 2],
      [1, 3],
    ],
    [3],
  ],
  [
    'in the same second',
    [
      [0, 1],
      [0, 3],
      [1, 2],
    ],
    [2],
  ],
  [
    'back and forth',
    [
      [0, 3],
      [1, 1],
      [0, 3],
      [0, 1],
    ],
    [1],
  ],
]) {
  test(`on a server that runs one task at a time, the last click wins (${what})`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous: false });
    await play(browser, clock, clicks);
    assert.deepEqual(browser.running, left);
    clock.pass(60);
    await browser.tracker.stop(browser.running);
    assert.deepEqual(browser.running, []);
    const [longest] = cattr.history(clock.zero).toSorted((a, b) => b[2] - b[1] - (a[2] - a[1]));
    assert.ok(longest[2] - longest[1] >= 55, JSON.stringify(longest));
    assert.deepEqual(browser.notices, []);
  });
}

for (const [what, last, expected] of [
  ['a stop', (tracker) => tracker.stop([1]), [[1, 0, 600]]],
  [
    'another start',
    (tracker) => tracker.start(2),
    [
      [1, 0, 597],
      [2, 600, 1797],
    ],
  ],
]) {
  test(`what ended without connection by ${what} ends there, even if another device started later`, async (t) => {
    const { cattr, clock, browser } = await setup(t, { simultaneous: false });
    const phone = await device(cattr, clock);
    await play(phone, clock, [
      [-100, 5],
      [10, 5],
    ]);
    await browser.tracker.load();
    clock.time = clock.zero;
    cattr.trouble = () => 'drop';
    await browser.tracker.start(1);
    clock.pass(600);
    await last(browser.tracker);
    cattr.trouble = () => undefined;
    clock.pass(1200);
    await phone.tracker.start(3);
    clock.pass(60);
    await browser.tracker.sync();
    assert.deepEqual(browser.running, [3]);
    await browser.tracker.stop([3]);
    const history = cattr.history(clock.zero).filter(([, from]) => from >= 0);
    assert.deepEqual(
      history.toSorted((a, b) => a[1] - b[1]),
      [...expected, [3, 1800, 1860]],
    );
    assert.deepEqual([browser.notices, phone.notices], [[], []]);
  });
}

test('the time that another task has is told once, and a second or two is not worth telling', async (t) => {
  const { cattr, clock, browser } = await setup(t, { simultaneous: false });
  await browser.tracker.start(1);
  const at = (seconds) => clock.zero + seconds * SECOND;
  cattr.records.push({ id: 98, task_id: 3, user_id: 2, from: at(30), to: at(31) });
  cattr.records.push({ id: 99, task_id: 3, user_id: 2, from: at(60), to: at(120) });
  clock.pass(300);
  let failures = 3;
  cattr.trouble = (path) => (path === 'time-intervals/remove' && failures-- > 0 ? 500 : undefined);
  await browser.tracker.stop([1]);
  assert.deepEqual(browser.running, []);
  assert.deepEqual(browser.notices, [{ type: 'overlap', taskId: 1, from: at(60), to: at(120) }]);
});

test('a server that began to answer with another time zone does not make the time disappear', async (t) => {
  const { cattr, clock, browser } = await setup(t);
  await browser.tracker.start(1);
  clock.pass(600);
  cattr.shift = 3 * 3600 * SECOND;
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.notices[0].code], [[1], 'time-zone']);
  cattr.shift = 0;
  await browser.tracker.stop([1]);
  assert.deepEqual([browser.running, browser.notices], [[], []]);
  assert.deepEqual(cattr.history(clock.zero), [[1, 0, 600]]);
});
