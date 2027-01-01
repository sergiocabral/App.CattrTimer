import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clock,
  dayOf,
  freeIn,
  span,
  splitByDay,
  startOf,
  startOfDay,
  startOfMonth,
  subtract,
} from '../public/time.js';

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

test('the free pieces come in order, without the ones that are not worth a minute', () => {
  const whole = { from: at(12, 13), to: at(12, 14) };
  const taken = [
    { from: at(12, 13, 30), to: at(12, 13, 40) },
    { from: at(12, 13, 10), to: at(12, 13, 29, 45) },
    { from: at(12, 13, 50), to: Infinity },
  ];
  assert.deepEqual(freeIn(whole, []), [whole]);
  assert.deepEqual(freeIn(whole, taken), [
    { from: at(12, 13), to: at(12, 13, 9, 59) },
    { from: at(12, 13, 40, 1), to: at(12, 13, 49, 59) },
  ]);
});

test('a day is written as the computer orders it, and read back', () => {
  for (const time of [at(12, 0), at(12, 23, 59, 59)]) assert.equal(dayOf(time), '2026-05-12');
  assert.equal(startOf('2026-05-12'), at(12, 0));
  for (const nothing of ['', '2026-05']) assert.equal(startOf(nothing), undefined);
});

test('a month begins in its first day, and the one before or after it may be in another year', () => {
  const first = (year, month) => new Date(year, month - 1, 1).getTime();
  assert.equal(startOfMonth(at(31, 23, 59, 59)), first(2026, 5));
  assert.equal(startOfMonth(first(2026, 5)), first(2026, 5));
  const end = new Date(2027, 0, 31, 12).getTime();
  assert.equal(startOfMonth(end, 1), first(2027, 2), 'February has no day 31');
  assert.equal(startOfMonth(end, -1), first(2026, 12));
});

test('minutes are told in hours when there is one', () => {
  assert.deepEqual([0, 45, 60, 90, 1620].map(span), ['0 min', '45 min', '1 h', '1 h 30 min', '27 h']);
});

test('the time shows hours, even more than a day of them', () => {
  assert.equal(clock(0), '00:00:00');
  assert.equal(clock(63_340.9), '17:35:40');
  assert.equal(clock(100 * 3600), '100:00:00');
});
