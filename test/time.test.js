import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock, splitByDay, startOfDay, subtract } from '../public/time.js';

const at = (day, hour, minute = 0, second = 0) => new Date(2026, 4, day, hour, minute, second).getTime();

test('a stretch inside one day stays whole', () => {
  assert.deepEqual(splitByDay(at(12, 9), at(12, 18)), [{ from: at(12, 9), to: at(12, 18) }]);
});

test('a stretch is cut at every midnight', () => {
  assert.deepEqual(splitByDay(at(12, 23, 30), at(14, 0, 20)), [
    { from: at(14, 0), to: at(14, 0, 20) },
    { from: at(13, 0), to: at(13, 23, 59, 59) },
    { from: at(12, 23, 30), to: at(12, 23, 59, 59) },
  ]);
});

test('nothing without a length is recorded', () => {
  assert.deepEqual(splitByDay(at(12, 9), at(12, 9)), []);
  assert.deepEqual(splitByDay(at(12, 9), at(12, 8)), []);
  assert.deepEqual(splitByDay(at(12, 23, 59, 59), at(13, 0)), []);
});

test('the cut follows the clocks when they change', (t) => {
  const zone = process.env.TZ;
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  process.env.TZ = 'America/New_York';
  if (new Date(2026, 0, 1).getTimezoneOffset() !== 300) return t.skip('This system does not change its zone');
  // On this day, the clocks went from 02:00 to 03:00, and the day had 23 hours.
  const day = new Date(2026, 2, 8).getTime();
  assert.equal(startOfDay(day, 1) - day, 23 * 3_600_000);
  assert.equal(splitByDay(day, startOfDay(day, 2)).length, 2);
});

test('what is taken leaves the rest free, and both ends count', () => {
  const whole = { from: 0, to: 100_000 };
  const taken = (...pairs) => pairs.map(([from, to]) => ({ from, to }));
  assert.deepEqual(subtract(whole, []), [whole]);
  assert.deepEqual(subtract(whole, taken([0, 100_000])), []);
  assert.deepEqual(subtract(whole, taken([-5000, 200_000])), []);
  assert.deepEqual(subtract(whole, taken([200_000, 300_000])), [whole]);
  assert.deepEqual(subtract(whole, taken([60_000, 70_000], [10_000, 20_000], [15_000, 30_000])), [
    { from: 71_000, to: 100_000 },
    { from: 31_000, to: 59_000 },
    { from: 0, to: 9000 },
  ]);
  // A long record followed by a short one inside it.
  assert.deepEqual(subtract(whole, taken([10_000, 80_000], [20_000, 30_000])), [
    { from: 81_000, to: 100_000 },
    { from: 0, to: 9000 },
  ]);
});

test('the time shows hours, even more than a day of them', () => {
  assert.equal(clock(0), '00:00:00');
  assert.equal(clock(63_340.9), '17:35:40');
  assert.equal(clock(100 * 3600), '100:00:00');
});
