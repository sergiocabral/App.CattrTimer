import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { SECOND, startOfDay } from '../public/time.js';
import { startCattr } from './cattr-server.js';
import { Clock, device } from './helpers.js';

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
  assert.ok(cattr.requests.length <= 18, `stopping five took ${cattr.requests.length} requests`);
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
    [1, 0, 599],
    [1, 600, 1200],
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
    [1, 0, 59],
    [1, 121, 300],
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
    [1, 0, 59],
    [1, 121, 300],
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
