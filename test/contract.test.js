import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Cattr, findServer, serverAddress, signIn } from '../public/cattr.js';
import { SECOND, startOfDay } from '../public/time.js';
import { startCattr } from './cattr-server.js';

/**
 * What the app expects from Cattr. It runs against the small server of the tests and, with CATTR_TEST_SERVER,
 * CATTR_TEST_EMAIL and CATTR_TEST_PASSWORD, against a real one, which shows whether both behave the same way.
 * Use a server made for tests, with a user who has two open tasks: these records are real until the end of the run, and
 * the task that it creates stays.
 */

const {
  CATTR_TEST_SERVER: real,
  CATTR_TEST_EMAIL: email = 'ana@example.org',
  CATTR_TEST_PASSWORD: password = 'secret',
} = process.env;

/** A random day of the past, always the same for the whole run. */
let day;
const at = (seconds) => day + (10 * 3600 + seconds) * SECOND;

let fake;
let server;
let session;
let cattr;
let first;
let second;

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

test('a new task is open, belongs to the user and accepts records', async () => {
  const projects = await cattr.projects();
  const project = projects.find(({ id }) => id === first.projectId);
  assert.deepEqual(project, { id: first.projectId, name: first.project });
  const task = { name: `Contract test ${Date.now()}`, projectId: project.id };
  const id = await cattr.createTask({ ...task, description: 'One line\nand another' });
  const stored = { ...task, id, project: project.name };
  assert.deepEqual(
    (await cattr.tasks()).find((one) => one.id === id),
    stored,
  );
  assert.deepEqual(await cattr.tasksById([id]), [stored]);
  const mark = await cattr.mark(id, at(3000));
  await cattr.remove(mark.id);

  const nowhere = { ...task, projectId: 0 };
  await assert.rejects(cattr.createTask(nowhere), { kind: 'refused', code: 'validation_failed' });
  await assert.rejects(cattr.createTask({ ...task, name: ' ' }), { kind: 'refused' });
});

test('a refusal says why', async () => {
  await assert.rejects(cattr.record(0, at(700), at(701)), (error) => {
    assert.deepEqual([error.kind, error.overlaps], ['refused', false]);
    assert.match(error.reason, /task/i);
    return true;
  });
});
