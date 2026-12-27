import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEEPS, NOTE, lasts } from '../public/beeper.js';
import { COUNTDOWN, Presence } from '../public/presence.js';
import { Store } from '../public/store.js';
import { MINUTE, SECOND } from '../public/time.js';
import { Clock, MemoryStorage } from './helpers.js';

/** One or more windows of a browser with some running tasks. */
function setup({ tasks = [1, 2], windows = 1, storage = new MemoryStorage(), clock = new Clock() } = {}) {
  const running = tasks.map((id) => ({ id, startedAt: clock.zero - SECOND }));
  const stops = [];
  const open = Array.from({ length: windows }, () => {
    const beeper = {
      unlocked: true,
      asleep: false,
      started: undefined,
      start: () => (beeper.started = clock.time),
      cancel: () => (beeper.started = undefined),
      played: (time) => !beeper.asleep && beeper.started !== undefined && clock.time - beeper.started >= time,
    };
    const presence = new Presence({
      store: new Store(storage, 'test'),
      beeper,
      tasks: () => [...running],
      stop(ids, at) {
        stops.push({ ids, at: (at - clock.zero) / SECOND });
        for (const id of ids)
          running.splice(
            running.findIndex((run) => run.id === id),
            1,
          );
      },
      now: clock.now,
    });
    return { presence, beeper };
  });
  open[0].presence.sign();
  return {
    clock,
    storage,
    running,
    stops,
    windows: open,
    ...open[0],
    get beeping() {
      return open.filter(({ beeper }) => beeper.started !== undefined).length;
    },
    /** The ticks of all the windows, second by second. */
    pass(seconds) {
      for (let second = 0; second < seconds; second += 1) {
        clock.pass(1);
        for (const { presence } of open) presence.tick();
      }
    },
  };
}

test('without a sign for ten minutes it beeps, and two minutes later it stops the tasks', () => {
  const room = setup();
  room.pass(599);
  assert.equal(room.beeping, 0);
  room.pass(1);
  assert.equal(room.beeping, 1);
  assert.equal(room.presence.countdown, room.clock.zero + 10 * MINUTE + COUNTDOWN);
  room.pass(119);
  assert.deepEqual(room.stops, []);
  room.pass(1);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: 720 }]);
  assert.deepEqual(room.presence.stopped, { at: room.clock.zero + 12 * MINUTE, tasks: [1, 2] });
  assert.deepEqual([room.beeping, room.presence.countdown], [0, undefined]);
  room.presence.forgetStopped();
  assert.equal(room.presence.stopped, undefined);
});

test('the warnings get closer and play the same soft note once more each time', () => {
  assert.deepEqual(
    BEEPS.map(({ at, times }) => [at, times]),
    [
      [0, 1],
      [60, 2],
      [90, 3],
      [110, 4],
    ],
  );
  assert.equal(COUNTDOWN / SECOND - BEEPS.at(-1).at, 10);
  for (const [index, beep] of BEEPS.entries()) {
    const next = BEEPS[index + 1]?.at ?? COUNTDOWN / SECOND;
    assert.ok(beep.at + lasts(beep) < next - 5, 'silence before the next one, and before the tasks stop');
  }
  assert.ok(NOTE.volume <= 0.25, 'never loud');
});

test('the line of the wait is full at a sign, and the countdown is its last quarter', () => {
  const room = setup();
  assert.deepEqual(room.presence.wait, { left: 1, beeps: 0 });
  room.pass(300);
  assert.deepEqual(room.presence.wait, { left: 0.625, beeps: 0 });
  room.pass(299);
  assert.equal(room.presence.wait.beeps, 0);
  room.pass(1);
  assert.deepEqual(room.presence.wait, { left: 0.25, beeps: 1 });
  room.pass(60);
  assert.deepEqual(room.presence.wait, { left: 0.125, beeps: 2 });
  room.pass(30);
  assert.deepEqual(room.presence.wait, { left: 0.0625, beeps: 3 });
  room.pass(20);
  assert.equal(room.presence.wait.beeps, 4);
  assert.ok(room.presence.wait.left > 0 && room.presence.wait.left < 0.03);
  room.presence.sign();
  assert.deepEqual(room.presence.wait, { left: 1, beeps: 0 });
  room.pass(720);
  assert.equal(room.presence.wait, undefined, 'the tasks stopped');
});

test('the countdown takes the same part of the line of the wait with other minutes', () => {
  for (const minutes of [1, 30, 240]) {
    const room = setup();
    room.presence.settings = { on: true, minutes };
    room.pass(minutes * 30);
    assert.deepEqual(room.presence.wait, { left: 0.625, beeps: 0 }, String(minutes));
    room.pass(minutes * 30);
    assert.deepEqual(room.presence.wait, { left: 0.25, beeps: 1 }, String(minutes));
  }
});

test('with few minutes, every sign takes the line of the wait back to the start', () => {
  const room = setup();
  room.presence.settings = { on: true, minutes: 1 };
  for (let second = 0; second < 90; second += 1) {
    room.pass(1);
    room.presence.sign();
    assert.ok(room.presence.wait.left > 0.99);
  }
  assert.equal(room.beeping, 0);
});

test('there is no line of the wait with nothing to look after', () => {
  assert.equal(setup({ tasks: [] }).presence.wait, undefined);
  const room = setup();
  room.presence.settings = { on: false, minutes: 10 };
  assert.equal(room.presence.wait, undefined);
});

test('the line of the wait is empty while the question of an absence waits', () => {
  const room = setup();
  room.beeper.asleep = true;
  room.pass(900);
  assert.notEqual(room.presence.question, undefined);
  assert.equal(room.presence.wait.left, 0);
  room.presence.answer(false);
  assert.deepEqual(room.presence.wait, { left: 1, beeps: 0 });
});

for (const second of [1, 59, 95, 119, 121]) {
  test(`a sign ${second} seconds after the first beep cancels everything`, () => {
    const room = setup();
    room.pass(600);
    room.clock.pass(second);
    room.presence.sign();
    assert.deepEqual(
      [room.beeping, room.presence.countdown, room.presence.question],
      [0, undefined, undefined],
    );
    room.pass(599);
    assert.equal(room.beeping, 0);
    room.pass(1);
    assert.deepEqual([room.beeping, room.stops], [1, []]);
  });
}

test('signs all the time never let it beep', () => {
  const room = setup();
  for (let minute = 0; minute < 60; minute += 1) {
    room.pass(60);
    room.presence.sign();
  }
  assert.deepEqual([room.beeping, room.stops], [0, []]);
});

test('turned off, it never stops anything', () => {
  const room = setup();
  room.presence.settings = { on: false, minutes: 10 };
  room.pass(3 * 3600);
  assert.deepEqual([room.beeping, room.stops, room.presence.question], [0, [], undefined]);
  room.presence.settings = { on: true, minutes: 1 };
  room.pass(59);
  assert.equal(room.beeping, 0);
  room.pass(1);
  assert.equal(room.beeping, 1);
});

test('without tasks of this browser there is nothing to check', () => {
  const room = setup({ tasks: [] });
  room.pass(3600);
  assert.equal(room.beeping, 0);
  room.running.push({ id: 1, startedAt: room.clock.time });
  room.presence.sign();
  room.pass(600);
  assert.equal(room.beeping, 1);
  room.running.length = 0;
  room.pass(1);
  assert.deepEqual([room.beeping, room.presence.countdown], [0, undefined], 'the phone stopped the task');
});

test('if the computer slept before the beeps, it asks and stops nothing', () => {
  const room = setup();
  room.pass(300);
  room.clock.pass(3600);
  room.pass(1);
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
  room.pass(1200);
  assert.deepEqual([room.beeping, room.stops], [0, []], 'the question waits for an answer');
  room.presence.answer(true);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: 720 }]);
  assert.equal(room.presence.question, undefined);
});

test('if the computer slept during the beeps, it asks and stops nothing', () => {
  const room = setup();
  room.pass(630);
  room.beeper.asleep = true;
  room.clock.pass(3600);
  room.pass(1);
  assert.deepEqual([room.beeping, room.stops], [0, []]);
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
  room.beeper.asleep = false;
  room.presence.answer(false);
  assert.deepEqual([room.stops, room.presence.question], [[], undefined]);
  room.pass(600);
  assert.equal(room.beeping, 1, 'the count and the check go on');
});

test('the first sign after a long sleep also asks', () => {
  const room = setup();
  room.pass(300);
  room.clock.pass(3600);
  room.presence.sign();
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
});

test('a short sleep only delays the beeps', () => {
  const room = setup();
  room.pass(590);
  room.clock.pass(60);
  room.pass(1);
  assert.equal(room.beeping, 1);
  room.pass(120);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: 590 + 60 + 1 + 120 }]);
});

test('if the app was closed, it asks when it opens', () => {
  const closed = setup();
  closed.pass(60);
  closed.presence.leave();
  closed.clock.pass(3600);
  const { storage, clock } = closed;
  const reopened = setup({ storage, clock });
  assert.equal(reopened.presence.question, clock.zero + 12 * MINUTE);
});

test('reopened soon, it asks nothing', () => {
  const closed = setup();
  closed.pass(60);
  closed.presence.leave();
  closed.clock.pass(300);
  const { storage, clock } = closed;
  const reopened = setup({ storage, clock });
  assert.equal(reopened.presence.question, undefined);
});

test('the question goes away if another device stops the tasks', () => {
  const room = setup();
  room.clock.pass(3600);
  room.pass(1);
  assert.ok(room.presence.question);
  room.running.length = 0;
  room.pass(1);
  assert.equal(room.presence.question, undefined);
});

test('only one window beeps, and a sign in any of them is enough', () => {
  const room = setup({ windows: 3 });
  room.pass(601);
  assert.equal(room.beeping, 1);
  const quiet = room.windows.find(({ beeper }) => beeper.started === undefined);
  assert.ok(quiet.presence.countdown, 'all of them show the countdown');
  quiet.presence.sign();
  room.pass(1);
  assert.equal(room.beeping, 0);
  room.pass(599 + 120);
  assert.deepEqual([room.stops.length, room.beeping], [1, 0]);
});

test('if the window that beeps closes, another one starts over', () => {
  const room = setup({ windows: 2 });
  room.pass(630);
  const index = room.windows.findIndex(({ beeper }) => beeper.started !== undefined);
  const [closed] = room.windows.splice(index, 1);
  closed.presence.leave();
  room.pass(1);
  assert.equal(room.windows[0].beeper.started, room.clock.time);
  room.pass(120);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: 751 }]);
});

test('if the window that beeps dies, another one asks', () => {
  const room = setup({ windows: 2 });
  room.pass(630);
  const index = room.windows.findIndex(({ beeper }) => beeper.started !== undefined);
  room.windows.splice(index, 1);
  room.pass(120);
  assert.deepEqual(room.stops, []);
  assert.equal(room.windows[0].presence.question, room.clock.zero + 12 * MINUTE);
});

test('a window with sound is the one that beeps', () => {
  const room = setup({ windows: 2 });
  room.windows[0].beeper.unlocked = false;
  room.pass(601);
  assert.deepEqual(
    room.windows.map(({ beeper }) => beeper.started !== undefined),
    [false, true],
  );
});

test('without sound, the countdown shows up and ends in a question', () => {
  const room = setup();
  room.beeper.unlocked = false;
  room.beeper.asleep = true;
  room.pass(603);
  assert.ok(room.presence.countdown);
  room.pass(120);
  assert.deepEqual(room.stops, []);
  assert.ok(room.presence.question);
});

test('the browser can tell later since when nobody is there', () => {
  const room = setup();
  room.pass(300);
  room.presence.sign();
  room.presence.left(room.clock.time - MINUTE);
  room.pass(539);
  assert.equal(room.beeping, 0);
  room.pass(1);
  assert.equal(room.beeping, 1);
});

test('a task that started after a long absence is not part of the question', () => {
  const room = setup();
  room.clock.pass(3600);
  // The person came back and started another one, before the app could ask.
  room.running.push({ id: 3, startedAt: room.clock.time });
  room.presence.sign();
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
  room.presence.answer(true);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: 720 }]);
  room.pass(1);
  assert.deepEqual([room.running.map(({ id }) => id), room.presence.question], [[3], undefined]);
});

test('with nothing running during the absence there is no question', () => {
  const room = setup({ tasks: [] });
  room.clock.pass(3600);
  room.running.push({ id: 1, startedAt: room.clock.time });
  room.presence.sign();
  room.pass(599);
  assert.deepEqual([room.presence.question, room.beeping], [undefined, 0]);
  room.pass(1);
  assert.equal(room.beeping, 1, 'the check begins with the task');
});

test('a question that nobody saw does not turn the check off', () => {
  const room = setup();
  room.clock.pass(3600);
  room.pass(1);
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
  // The person goes on working in other programs, and then leaves.
  for (let minute = 0; minute < 60; minute += 1) {
    room.presence.sign();
    room.pass(60);
  }
  assert.deepEqual([room.beeping, room.stops], [0, []]);
  assert.ok(room.presence.question, 'it still waits');
  room.presence.sign();
  const left = room.clock.time;
  room.pass(720);
  assert.deepEqual(room.stops, [{ ids: [1, 2], at: (left - room.clock.zero) / SECOND + 720 }]);
  room.pass(1);
  assert.equal(room.presence.question, undefined);
  assert.ok(room.presence.stopped);
});

test('the question is about the last absence', () => {
  const room = setup();
  room.clock.pass(3600);
  room.presence.sign();
  assert.equal(room.presence.question, room.clock.zero + 12 * MINUTE);
  room.pass(60);
  room.presence.sign();
  const left = room.clock.time;
  room.clock.pass(3600);
  room.presence.sign();
  assert.equal(room.presence.question, left + 12 * MINUTE);
});
