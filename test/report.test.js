import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paint, tagOf } from '../public/colors.js';
import { addUp, piecesOf } from '../public/report.js';

const at = (day, hour, minute = 0, second = 0) => new Date(2026, 4, day, hour, minute, second).getTime();
const day = { from: at(12, 0), to: at(13, 0) };
const tasks = [
  { id: 1, name: 'Menu', project: 'Website', projectId: 1, description: '' },
  { id: 2, name: 'Tests', project: 'Website', projectId: 1, description: '' },
  { id: 5, name: 'Logs', project: 'Tools', projectId: 2, description: '' },
];
const record = (taskId, from, to) => ({ taskId, from, to });

test('the minutes of each task add up to what the totals say', () => {
  // 90 seconds are 2 minutes, and 89 are 1: the seconds together would say 3 minutes, and who adds reads 4.
  const records = [
    record(1, at(12, 9), at(12, 9, 1, 29)),
    record(2, at(12, 10), at(12, 10, 1, 29)),
    record(5, at(12, 11), at(12, 11, 1, 30)),
    record(5, at(12, 12), at(12, 12, 0, 0) + 1000), // The mark of a running task.
  ];
  const { projects, minutes } = addUp({ ...day, records, tasks });
  assert.deepEqual(
    projects.map((project) => [project.name, project.minutes, project.tasks.map((task) => task.minutes)]),
    [
      ['Tools', 2, [2]],
      ['Website', 2, [1, 1]],
    ],
  );
  assert.equal(minutes, 4);
});

test('only the time inside the period counts, and a task without a minute is not there', () => {
  const records = [
    record(1, at(11, 23), at(12, 1)),
    record(2, at(12, 23, 30), at(13, 5)),
    record(5, at(12, 8), at(12, 8, 0, 20)),
    record(5, at(13, 0), at(13, 1)),
  ];
  const { projects, minutes } = addUp({ ...day, records, tasks });
  assert.equal(minutes, 90);
  assert.deepEqual(
    projects.map(({ tasks: some }) => some.map(({ name, minutes: own }) => [name, own])),
    [
      [
        ['Menu', 60],
        ['Tests', 30],
      ],
    ],
  );
});

test('two tasks at the same time are told apart from one after the other', () => {
  const together = (...records) => addUp({ ...day, records, tasks }).together;
  assert.equal(together(record(1, at(12, 9), at(12, 10)), record(2, at(12, 10), at(12, 11))), false);
  assert.equal(together(record(1, at(12, 9), at(12, 10, 0, 20)), record(2, at(12, 10), at(12, 11))), false);
  assert.equal(together(record(1, at(12, 9), at(12, 10)), record(2, at(12, 9, 30), at(12, 9, 45))), true);
  assert.equal(together(record(1, at(12, 9), at(12, 10)), record(1, at(12, 9, 30), at(12, 11))), false);
  // The long one goes over a short one of its own before it meets the other.
  const long = record(1, at(12, 9), at(12, 12));
  const short = record(1, at(12, 9, 10), at(12, 9, 20));
  assert.equal(together(short, long, record(5, at(12, 11), at(12, 11, 30))), true);
  // What happened together in another day is not in this report.
  assert.equal(together(record(1, at(11, 9), at(11, 10)), record(2, at(11, 9), at(12, 1))), false);
});

test('a report of some projects only knows about them', () => {
  const records = [record(1, at(12, 9), at(12, 10)), record(5, at(12, 9), at(12, 11))];
  const all = { ...day, records, tasks };
  assert.deepEqual([addUp(all).minutes, addUp(all).together], [180, true]);
  assert.deepEqual([addUp(all, [1]).minutes, addUp(all, [1]).together], [60, false]);
  assert.deepEqual(addUp(all, []).projects, []);
});

test('the notes are the ones of the period, and what has no day is always there', () => {
  const description =
    'Everything about the menu\n- 2026-05-11: Before\n- 2026-05-12: The icon\n- 2026-05-13: After';
  const told = (one, from, to) => {
    const records = [record(1, at(12, 9), at(12, 10))];
    return addUp({ from, to, records, tasks: [{ ...tasks[0], description: one }] }).projects[0].tasks[0]
      .notes;
  };
  const mine = 'Everything about the menu\n- 2026-05-12: The icon';
  assert.equal(told(description, day.from, day.to), mine);
  assert.equal(told(description, at(11, 0), at(14, 0)), description);
  const html =
    '<p>Everything about the menu</p><ul><li>2026-05-11: Before</li><li>2026-05-12: The icon</li></ul>';
  assert.equal(told(html, day.from, day.to), mine);
});

test('a task that is not there anymore still has its hours', () => {
  const { projects } = addUp({ ...day, records: [record(9, at(12, 9), at(12, 10))], tasks });
  assert.deepEqual(projects, [
    { id: 0, name: '', minutes: 60, tasks: [{ id: 9, name: '#9', minutes: 60, notes: '' }] },
  ]);
});

test('the chart has the projects, or the tasks of the only one, and the small ones go together', () => {
  const some = (count) =>
    Array.from({ length: count }, (_, index) => ({ id: index + 1, name: `${index}`, minutes: 100 - index }));
  const seen = (projects) => {
    const { pieces, rest } = piecesOf(projects);
    return [pieces.map(({ id, name, minutes }) => ({ id, name, minutes })), rest];
  };
  assert.deepEqual(seen(some(3).map((project) => ({ ...project, tasks: [] }))), [some(3), 0]);
  assert.deepEqual(seen([{ id: 1, tasks: some(8) }]), [some(8), 0]);
  const last = { id: undefined, name: undefined, minutes: 93 + 92 + 91 };
  assert.deepEqual(seen([{ id: 1, tasks: some(10) }]), [[...some(7), last], 3]);
});

test('the percentages add up to 100', () => {
  const percents = (...minutes) =>
    piecesOf(minutes.map((some, id) => ({ id, minutes: some }))).pieces.map(({ percent }) => percent);
  assert.deepEqual(percents(50, 50), [50, 50]);
  assert.deepEqual(percents(1, 1, 1), [34, 33, 33]);
  assert.deepEqual(percents(4083, 3875, 2065, 1810, 261, 90), [33, 32, 17, 15, 2, 1]);
  assert.deepEqual(percents(9990, 10), [100, 0], 'the small one is there, and is less than 1');
});

test('a piece of the chart keeps its color, and never repeats or touches one that looks like it', () => {
  assert.deepEqual(paint([1, 3, 2]), ['1', '3', '2']);
  assert.deepEqual(paint([12, 2, 22])[0], tagOf(12), 'the first one keeps its own');
  for (let seed = 0; seed < 500; seed += 1) {
    const ids = Array.from({ length: (seed % 8) + 1 }, (_, index) => (seed * 7 + index * (seed % 13)) % 40);
    const tags = paint(ids, seed % 2 === 1);
    assert.equal(new Set(tags).size, ids.length, `${ids}`);
  }
  // Violet and indigo, and the last piece beside the first.
  assert.notEqual(paint([0, 6])[1], '6');
  assert.notEqual(paint([0, 3, 2, 6]).at(-1), '6');
  assert.equal(paint([1, 9], true)[1] === '9', false, 'the gray is for what is left');
});
