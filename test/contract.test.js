import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Cattr, findServer, serverAddress, signIn } from '../public/cattr.js';
import { SECOND, startOfDay } from '../public/time.js';
import { startCattr } from './cattr-server.js';

/**
 * What the app expects from Cattr. It runs against the small server of the tests and, with CATTR_TEST_SERVER,
 * CATTR_TEST_EMAIL and CATTR_TEST_PASSWORD, against a real one, which shows whether both behave the same way.
 * Use a server made for tests, with a user who has two open tasks: these records are real until the end of the run, and
 * the tasks that it creates stay, closed if the user manages the project.
 */

const {
  CATTR_TEST_SERVER: real,
  CATTR_TEST_EMAIL: email = 'ana@example.org',
  CATTR_TEST_PASSWORD: password = 'secret',
} = process.env;

/** A random day of the past, always the same for the whole run. */
let day;
const at = (seconds) => day + (10 * 3600 + seconds) * SECOND;

// Cattr takes 120 requests a minute from each person, and a whole run as a manager needs more.
if (real) {
  const { fetch } = globalThis;
  const asked = [];
  globalThis.fetch = async (...request) => {
    while (Date.now() - (asked.at(-110) ?? 0) < 61 * SECOND)
      await new Promise((next) => setTimeout(next, 250));
    asked.push(Date.now());
    return fetch(...request);
  };
}

let fake;
let server;
let session;
let cattr;
let first;
let second;

/** Asks Cattr itself, for what the app does not read. */
async function ask(path, body) {
  const response = await fetch(`${server}/api/${path}`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify(body),
  });
  return (await response.json()).data;
}

before(async () => {
  fake = real ? undefined : await startCattr();
  server = real ?? fake.address;
  session = await signIn(server, email, password);
  cattr = new Cattr(session);
  [first, second] = await cattr.tasks();
  assert.ok(second, 'this user needs two open tasks');
  // It has to be an empty day, because the tests remove all that is in it.
  do day = startOfDay(Date.now(), -40 - Math.floor(Math.random() * 3000));
  while ((await cattr.records(startOfDay(day, -1), startOfDay(day, 2))).length);
});

after(async () => {
  for (const { id } of await cattr.records(day, day + 86_400 * SECOND)) await cattr.remove(id);
  await cattr.signOut();
  await assert.rejects(cattr.tasks(), { kind: 'denied' });
  await fake?.close();
});

test('the server is found by the address that the person has at hand', async () => {
  const { host } = new URL(server);
  for (const typed of [server, `${server}/`, `${server}/api`, ` ${server}/dashboard?tab=1 `, host]) {
    assert.equal(await findServer(typed), server, typed);
  }
  await assert.rejects(findServer('http://127.0.0.1:9'), { kind: 'offline' });
  assert.throws(() => serverAddress('not an address'), TypeError);
});

test('a Cattr that is too old for the app is told apart', async (t) => {
  let answer;
  t.mock.method(globalThis, 'fetch', async () => Response.json(answer));
  for (const version of ['4.1.0', '4.10.2', '5.0.0', 'main', null]) {
    answer = { data: { cattr: true, version } };
    assert.equal(await findServer('cattr.example.org'), 'https://cattr.example.org', version);
  }
  for (const old of [{ data: { cattr: true, version: '4.0.2' } }, { success: true, cattr: true }]) {
    answer = old;
    await assert.rejects(findServer('cattr.example.org'), { kind: 'refused', code: 'too-old' });
  }
  answer = { data: {} };
  await assert.rejects(findServer('cattr.example.org'), { kind: 'refused', code: 'not-cattr' });
});

test('an address with http is also tried with https, without waiting for one after the other', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url);
    if (!url.startsWith('https:')) throw new TypeError('Failed to fetch');
    return Response.json({ data: { cattr: true, version: '4.5.0' } });
  });
  assert.equal(await findServer('http://cattr.example.org/tasks'), 'https://cattr.example.org/tasks');
  assert.equal(asked.length, 4);
  asked.length = 0;
  await assert.rejects(findServer('http://localhost:8080'), { kind: 'offline' });
  assert.deepEqual(asked, ['http://localhost:8080/api/status'], 'nobody has https in their own computer');
  assert.equal(await findServer('cattr.lan'), 'https://cattr.lan', 'a name of the local network may have it');
});

test('an address without http or https is taken as https, except in the local network', () => {
  const addresses = {
    'cattr.example.org': 'https://cattr.example.org',
    'example.org/cattr/': 'https://example.org/cattr',
    'http://cattr.example.org': 'http://cattr.example.org',
    'localhost:8080': 'http://localhost:8080',
    '192.168.0.10': 'http://192.168.0.10',
    '172.20.1.5:81': 'http://172.20.1.5:81',
    '172.200.1.5': 'https://172.200.1.5',
    'cattr.lan:8080': 'http://cattr.lan:8080',
    'NAS/cattr': 'http://nas/cattr',
    'https://nas': 'https://nas',
    'lan.example.org': 'https://lan.example.org',
    'localhost.example.org': 'https://localhost.example.org',
  };
  for (const [typed, address] of Object.entries(addresses)) assert.equal(serverAddress(typed), address);
});

test('a wrong password and an unknown access are told apart from other failures', async () => {
  const denied = { kind: 'denied', code: 'authorization.unauthorized' };
  await assert.rejects(signIn(server, email, 'wrong'), denied);
  await assert.rejects(new Cattr({ ...session, token: 'nothing' }).tasks(), denied);
});

test('the open tasks come with their projects', () => {
  assert.equal(typeof first.id, 'number');
  assert.ok(first.name && first.project && second.id !== first.id);
});

test('a mark is found again, and an ordinary record is not taken for one', async () => {
  const { id, startedAt } = await cattr.mark(first.id, at(0));
  assert.equal(startedAt, at(0));
  await cattr.record(first.id, at(10), at(11));
  const marks = (await cattr.marks()).filter(({ startedAt }) => startedAt >= day && startedAt < at(3600));
  assert.deepEqual(marks, [
    {
      id,
      taskId: first.id,
      from: at(-2),
      to: at(-1),
      startedAt: at(0),
      name: first.name,
      project: first.project,
      projectId: first.projectId,
    },
  ]);
  await cattr.remove(id);
  await cattr.remove(id);
  assert.equal(
    (await cattr.marks()).some((mark) => mark.id === id),
    false,
  );
});

test('a record overlaps from its first to its last second', async () => {
  await cattr.record(first.id, at(100), at(200));
  for (const [from, to] of [
    [90, 100],
    [200, 210],
    [120, 130],
    [50, 300],
  ]) {
    await assert.rejects(cattr.record(first.id, at(from), at(to)), { kind: 'refused', overlaps: true });
  }
  await cattr.record(first.id, at(90), at(99));
  await cattr.record(first.id, at(201), at(210));
  const records = (await cattr.records(at(99), at(200))).sort((a, b) => a.from - b.from);
  assert.deepEqual(
    records.map(({ taskId, from, to }) => [taskId, from, to]),
    [
      [first.id, at(90), at(99)],
      [first.id, at(100), at(200)],
    ],
  );
});

test('the server check tells the truth and stores nothing', async () => {
  await cattr.record(first.id, at(400), at(500));
  const taken = { from: at(450), to: at(451) };
  const accepts = await cattr.acceptsOverlap(taken);
  const { length } = await cattr.records(day, day + 86_400 * SECOND);
  if (accepts) await cattr.record(second.id, taken.from, taken.to);
  else await assert.rejects(cattr.record(second.id, taken.from, taken.to), { overlaps: true });
  assert.equal((await cattr.records(day, day + 86_400 * SECOND)).length, length + Number(accepts));
  if (fake) {
    fake.simultaneous = false;
    assert.equal(await cattr.acceptsOverlap(taken), false);
    fake.simultaneous = true;
  }
});

test('the total of a day leaves out what crosses its limits', async () => {
  const next = startOfDay(day, 1);
  const total = async () => (await cattr.totals(day, next - SECOND)).get(second.id) ?? 0;
  const before = await total();
  await cattr.record(second.id, day, day + 60 * SECOND);
  await cattr.record(second.id, next - 60 * SECOND, next - SECOND);
  assert.equal(await total(), before + 60 + 59);
  await cattr.record(second.id, day - 60 * SECOND, day - SECOND);
  await cattr.record(second.id, next, next + 60 * SECOND);
  assert.equal(await total(), before + 60 + 59);
  for (const record of await cattr.records(day - 60 * SECOND, next + 60 * SECOND))
    await cattr.remove(record.id);
});

test('the last record is the one that starts last', async () => {
  const future = startOfDay(Date.now(), 400);
  await cattr.record(first.id, future, future + SECOND);
  const last = await cattr.lastRecord();
  assert.deepEqual([last.taskId, last.from], [first.id, future]);
  await cattr.remove(last.id);
});

test('the last uses come from the records that start last, each task once', async () => {
  const future = startOfDay(Date.now(), 400);
  await cattr.record(first.id, future, future + 60 * SECOND);
  await cattr.record(second.id, future + 90 * SECOND, future + 100 * SECOND);
  await cattr.record(first.id, future + 120 * SECOND, future + 180 * SECOND);
  const uses = await cattr.uses();
  assert.deepEqual(uses.slice(0, 2), [
    [first.id, future + 180 * SECOND],
    [second.id, future + 100 * SECOND],
  ]);
  assert.equal(new Set(uses.map(([id]) => id)).size, uses.length);
  for (const { id } of await cattr.records(future, future + 180 * SECOND)) await cattr.remove(id);
});

test('the groups come in the order of the tree, and each project tells its own', async (t) => {
  if (fake) {
    fake.groups = [
      { id: 7, name: 'Customers' },
      { id: 9, name: 'Abroad', parent: 7 },
    ];
    fake.groupOf = { 1: 9 };
    t.after(() => Object.assign(fake, { groups: [], groupOf: {} }));
  }
  const groups = await cattr.groups();
  if (!groups.length) return t.skip('this server has no group of projects');
  const before = new Set();
  for (const { id, name, parent } of groups) {
    assert.ok(typeof id === 'number' && name);
    assert.ok(parent === undefined || before.has(parent), 'a group comes after the one that it is in');
    before.add(id);
  }
  for (const { group } of await cattr.projects()) assert.ok(group === undefined || before.has(group));
  assert.ok((await cattr.projects()).some(({ group }) => group));
});

test('a new task is open, belongs to the user and accepts records', async () => {
  const projects = await cattr.projects();
  const project = projects.find(({ id }) => id === first.projectId);
  assert.deepEqual([project.id, project.name], [first.projectId, first.project]);
  const task = { name: `Contract test ${Date.now()}`, projectId: project.id };
  const id = await cattr.createTask({ ...task, description: 'One line\nand another' });
  const stored = { ...task, id, project: project.name, ...(first.locked && { locked: true }) };
  assert.deepEqual(
    (await cattr.tasks()).find((one) => one.id === id),
    stored,
  );
  assert.deepEqual(await cattr.tasksById([id]), [stored]);
  assert.deepEqual(await cattr.describedTasks([id]), [{ ...stored, description: 'One line\nand another' }]);
  const mark = await cattr.mark(id, at(3000));
  await cattr.remove(mark.id);

  const nowhere = { ...task, projectId: 0 };
  await assert.rejects(cattr.createTask(nowhere), { kind: 'refused', code: 'validation_failed' });
  await assert.rejects(cattr.createTask({ ...task, name: ' ' }), { kind: 'refused' });
});

test('a task closes, opens again and changes with its priority and its due date', async (t) => {
  const name = `Contract change ${Date.now()}`;
  const id = await cattr.createTask({ name, projectId: first.projectId, description: 'Kept' });
  if (first.locked) {
    await assert.rejects(cattr.closeTask(id), { kind: 'refused', code: 'authorization.forbidden' });
    assert.ok((await cattr.tasks()).some((task) => task.id === id));
    return t.skip('this user does not manage the project, and Cattr leaves the tasks as they are');
  }
  // What a manager sets in the panel, and the app never touches.
  const high = (await ask('priorities/list', {})).at(-1).id;
  const { project_id, status_id: open } = await ask('tasks/show', { id });
  await ask('tasks/edit', { id, project_id, priority_id: high, due_date: '2031-05-20' });
  const kept = async () => {
    const { priority_id, due_date, description } = await ask('tasks/show', { id });
    return [priority_id, due_date.slice(0, 10), description];
  };
  assert.deepEqual(await kept(), [high, '2031-05-20', 'Kept']);

  assert.equal(await cattr.closeTask(id), open);
  assert.equal(
    (await cattr.tasks()).some((task) => task.id === id),
    false,
  );
  const task = { id, name, project: first.project, projectId: first.projectId };
  assert.deepEqual((await cattr.closedTasks({ words: name })).tasks, [{ ...task, closed: true }]);
  assert.deepEqual(await kept(), [high, '2031-05-20', 'Kept']);

  await cattr.reopenTask(id, open);
  assert.deepEqual(
    (await cattr.tasks()).find((one) => one.id === id),
    task,
  );
  assert.equal((await ask('tasks/show', { id })).status_id, open);
  assert.deepEqual((await cattr.closedTasks({ words: name })).tasks, []);

  await cattr.editTask(id, { name: `${name} again` });
  assert.deepEqual(await cattr.task(id), { ...task, name: `${name} again`, description: 'Kept' });
  await cattr.editTask(id, { description: 'One line\nand another' });
  assert.deepEqual(await kept(), [high, '2031-05-20', 'One line\nand another']);
  // The editor of the panel writes HTML, and Cattr keeps what it receives.
  const html = '<p>One <strong>line</strong> &amp; another</p><ul><li>- 1 &lt; 2</li></ul>';
  for (const text of [html, 'One <b> & "two"\n- 2027-01-31: três', '<p><br></p>']) {
    let before;
    await cattr.editTask(id, { description: (now) => ((before = now), text) });
    assert.ok(before);
    assert.deepEqual(await kept(), [high, '2031-05-20', text]);
  }
  await assert.rejects(cattr.editTask(id, { name: `${name} again`, projectId: 2 ** 30 }), {
    kind: 'refused',
    code: 'validation_failed',
  });

  await cattr.closeTask(id);
  await cattr.reopenTask(id);
  assert.ok(
    (await cattr.tasks()).some((one) => one.id === id),
    'without a status to go back to, it is open',
  );
  await cattr.closeTask(id);
  await assert.rejects(cattr.closeTask(0), { kind: 'refused', code: 'task-gone' });
  await assert.rejects(cattr.task(0), { kind: 'refused', code: 'task-gone' });
});

test('a task that closes while it runs keeps its mark and accepts its hours', async (t) => {
  if (first.locked) return t.skip('this user does not manage the project');
  const id = await cattr.createTask({ name: `Contract running ${Date.now()}`, projectId: first.projectId });
  const mark = await cattr.mark(id, at(4000));
  await cattr.closeTask(id);
  const marks = async () => (await cattr.marks()).filter(({ taskId }) => taskId === id).map((one) => one.id);
  assert.deepEqual(await marks(), [mark.id]);
  // This is how the app stops a task: its hours come first, and then the mark goes away.
  const hours = await cattr.record(id, at(4000), at(4600));
  assert.deepEqual([hours.taskId, hours.from, hours.to], [id, at(4000), at(4600)]);
  await cattr.remove(mark.id);
  assert.deepEqual(await marks(), []);
  assert.ok((await cattr.records(at(4000), at(4600))).some((record) => record.id === hours.id));
});

test('the closed tasks come in pages, the last one to change first, by words and by project', async (t) => {
  if (first.locked) return t.skip('this user does not manage the project');
  const stamp = `page${Date.now()}`;
  const ids = [];
  for (const letter of ['a', 'b', 'c']) {
    ids.push(await cattr.createTask({ name: `Contract ${stamp} ${letter}`, projectId: first.projectId }));
  }
  await cattr.closeTask(ids[0]);
  await cattr.closeTask(ids[1]);
  // Cattr keeps the moment of a change in seconds.
  await new Promise((resolve) => setTimeout(resolve, real ? 1100 : 0));
  await cattr.closeTask(ids[2]);
  const read = async (query) => {
    const { tasks, more } = await cattr.closedTasks({ words: stamp, ...query });
    return [tasks.map(({ id }) => id), more];
  };
  const [all] = await read();
  assert.equal(all[0], ids[2]);
  assert.deepEqual(
    all.toSorted((a, b) => a - b),
    ids,
  );
  const [start, more] = await read({ limit: 2 });
  const [rest, end] = await read({ limit: 2, offset: 2 });
  assert.deepEqual([start, more, end], [all.slice(0, 2), true, false]);
  assert.deepEqual(rest, all.slice(2));
  assert.deepEqual(await read({ projectIds: [first.projectId] }), [all, false]);
  const others = (await cattr.projects()).map(({ id }) => id).filter((id) => id !== first.projectId);
  assert.deepEqual(await read({ projectIds: others }), [[], false]);
  assert.deepEqual(await read({ projectIds: [...others, first.projectId] }), [all, false]);
  assert.deepEqual(await read({ words: stamp.toUpperCase() }), [all, false], 'capital letters do not matter');
  assert.deepEqual(await read({ words: `${stamp} no` }), [[], false], 'it is one piece of text');
});

test('what a user may not change is told with the task', async () => {
  if (fake) {
    fake.managers = [];
    const tasks = await cattr.tasks();
    assert.ok(tasks.length && tasks.every((task) => task.locked));
    assert.ok((await cattr.closedTasks()).tasks.every((task) => task.locked && task.closed));
    await assert.rejects(cattr.closeTask(first.id), { kind: 'refused', code: 'authorization.forbidden' });
    await assert.rejects(cattr.editTask(first.id, { name: 'Other' }), { code: 'authorization.forbidden' });
    fake.managers = [2];
  }
  assert.equal((await cattr.task(first.id)).locked, first.locked);
});

test('time by hand is a record as the others, if the person may add it', async (t) => {
  const hand = await cattr.record(first.id, at(5000), at(5600), true).catch((error) => error);
  if (real && hand.code === 'authorization.forbidden') return t.skip('this user may not add time by hand');
  assert.deepEqual([hand.taskId, hand.from, hand.to], [first.id, at(5000), at(5600)]);
  const counted = await cattr.record(first.id, at(5700), at(5760));
  const marked = (await cattr.records(at(5000), at(5760))).map(({ id, byHand = false }) => [id, byHand]);
  assert.deepEqual(
    marked.sort(([a], [b]) => a - b),
    [
      [hand.id, true],
      [counted.id, false],
    ],
  );
  await cattr.remove(counted.id);
  const [record] = (
    await ask('time-intervals/list', { where: { id: ['=', hand.id], user_id: ['=', session.user.id] } })
  ).filter(({ id }) => id === hand.id);
  assert.equal(Boolean(record.is_manual), true);
  await cattr.remove(hand.id);
  if (!fake) return;
  fake.byHand = [];
  await assert.rejects(cattr.record(first.id, at(5000), at(5600), true), { code: 'authorization.forbidden' });
  fake.byHand = [2];
});

test('a refusal says why', async () => {
  await assert.rejects(cattr.record(0, at(700), at(701)), (error) => {
    assert.deepEqual([error.kind, error.overlaps], ['refused', false]);
    assert.match(error.reason, /task/i);
    return true;
  });
});
