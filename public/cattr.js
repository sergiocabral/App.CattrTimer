import { SECOND } from './time.js';

/** All that the timer asks from a Cattr server. Written for Cattr 4.5. */

const PATIENCE = 15 * SECOND;
const GONE = ['interval_already_deleted', 'page_not_found'];
/** The own computer and the numbers of the local networks. */
const PRIVATE = /^(localhost$|\[::1\]|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** The names that only exist inside a network. No public address ends like them. */
const INTERNAL =
  /^[^.]+$|\.(local|localhost|localdomain|intranet|internal|private|corp|home|lan|home\.arpa)$/;
const DAY = 86_400 * SECOND;

/**
 * `kind` says what to do: `offline` is worth another try later and `failed` right away, `denied` needs a new sign-in
 * and `refused` is final.
 */
export class CattrError extends Error {
  constructor(kind, { code, message, fields } = {}) {
    super(message || code || kind);
    this.kind = kind;
    this.code = code;
    this.fields = fields ?? {};
  }

  /** The user already has a record at this time. */
  get overlaps() {
    return 'end_at' in this.fields;
  }

  /** What the server said about it, in its own language. */
  get reason() {
    return Object.values(this.fields)[0]?.[0] ?? this.message;
  }
}

async function request(server, path, { token, body } = {}) {
  let response;
  let answer;
  try {
    response = await fetch(`${server}/api/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        accept: 'application/json',
        'x-paginate': 'false',
        ...(body && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body && JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
      keepalive: path === 'auth/logout', // It goes on if the window closes.
      signal: AbortSignal.timeout(PATIENCE),
    });
    answer = await response.text();
  } catch {
    throw new CattrError('offline');
  }
  try {
    answer = JSON.parse(answer || '{}');
  } catch {
    // A page in place of an answer comes from a proxy with the server down, or from something that is not Cattr.
    const code = response.status >= 500 ? 'unavailable' : 'not-cattr';
    throw new CattrError(response.ok ? 'refused' : 'offline', { code });
  }
  if (response.ok) return answer.data ?? answer;
  const { status } = response;
  const { error } = answer;
  if (status === 401 || error?.code === 'authorization.user_disabled') throw new CattrError('denied', error);
  if (status === 429) throw new CattrError('offline', error);
  throw new CattrError(status >= 500 ? 'failed' : 'refused', error);
}

export const isPrivate = (address) => PRIVATE.test(new URL(address).hostname);

/** The base address of what the person typed. Without https:// or http://, only a local server gets http. */
export function serverAddress(text) {
  const typed = text.trim();
  if (/\s/.test(typed)) throw new TypeError('Invalid address'); // Some browsers take it for a name.
  const complete = /^https?:\/\//i.test(typed);
  const url = new URL(complete ? typed : `https://${typed}`);
  if (!complete && (PRIVATE.test(url.hostname) || INTERNAL.test(url.hostname))) url.protocol = 'http:';
  return (url.origin + url.pathname).replace(/\/+$/, '').replace(/\/api$/, '');
}

/** Finds the server, even if the address came with the page of the panel that was open or without the s of https. */
export async function findServer(text) {
  const typed = serverAddress(text);
  const secure = isPrivate(typed) ? typed : typed.replace(/^http:/, 'https:');
  const places = new Set([typed, secure].flatMap((address) => [address, new URL(address).origin]));
  // All at once, because a place without an answer takes long.
  const checks = [...places].map(async (server) => {
    try {
      const { cattr, version } = await request(server, 'status');
      if (cattr && !isOld(version)) return { server };
      return { failure: new CattrError('refused', { code: cattr ? 'too-old' : 'not-cattr' }) };
    } catch (failure) {
      // Cattr tells its status to everybody.
      const other = failure.kind === 'refused' || failure.kind === 'denied';
      return { failure: other ? new CattrError('refused', { code: 'not-cattr' }) : failure };
    }
  });
  const failures = [];
  for (const check of checks) {
    const { server, failure } = await check;
    if (server) return server;
    failures.push(failure);
  }
  throw failures.find(({ kind }) => kind !== 'offline') ?? failures[0];
}

/** Before 4.1 the times of Cattr do not say their time zone. Who builds a version of their own knows better. */
function isOld(version = '0') {
  const [major, minor] = String(version)
    .split('.')
    .map((part) => parseInt(part, 10));
  return major < 4 || (major === 4 && minor < 1);
}

export async function signIn(server, email, password) {
  const { access_token: token, user } = await request(server, 'auth/login', { body: { email, password } });
  return { server, token, user: { id: user.id, name: user.full_name, email: user.email } };
}

const iso = (time) => new Date(time).toISOString();

const toRecord = (record) => ({
  id: record.id,
  taskId: record.task_id,
  from: Date.parse(record.start_at),
  to: Date.parse(record.end_at),
});

const toTask = ({ id, task_name, project }) => ({
  id,
  name: task_name,
  project: project?.name ?? '',
  projectId: project?.id,
});

const withStart = (mark) => ({ ...mark, startedAt: mark.to + SECOND });

export class Cattr {
  #server;
  #token;
  #userId;

  constructor({ server, token, user }) {
    this.#server = server;
    this.#token = token;
    this.#userId = user.id;
  }

  #call(path, body) {
    return request(this.#server, path, { token: this.#token, body });
  }

  signOut() {
    return this.#call('auth/logout', {});
  }

  /** The open tasks assigned to the user. */
  async tasks() {
    const where = { 'users.id': ['=', [this.#userId]], 'status.active': ['=', 1] };
    return (await this.#call('tasks/list', { where, with: ['project'] })).map(toTask);
  }

  /** Any tasks that the user may see, open or not. */
  async tasksById(ids) {
    return (await this.#call('tasks/list', { where: { id: ['in', ids] }, with: ['project'] })).map(toTask);
  }

  /** The projects where a task may be created. Cattr hides the ones that the user does not take part in. */
  async projects() {
    const projects = await this.#call('projects/list', { where: { source: ['=', 'internal'] } });
    return projects.map(({ id, name }) => ({ id, name }));
  }

  /** Stores an open task for the user. Cattr takes one without a status too, and then no list shows it. */
  async createTask({ name, projectId, description }) {
    const first = { where: { active: ['=', 1] }, orderBy: ['order'], limit: 1 };
    const [status] = await this.#call('statuses/list', first);
    const { id } = await this.#call('tasks/create', {
      project_id: projectId,
      task_name: name,
      users: [this.#userId],
      status_id: status?.id,
      ...(description && { description }), // An empty one is refused.
    });
    return id;
  }

  /** Seconds of each task between two moments, without the records that cross one of them. */
  async totals(from, to) {
    const range = { user_id: this.#userId, start_at: iso(from), end_at: iso(to) };
    const { tasks } = await this.#call('time/tasks', range);
    return new Map(tasks.map(({ id, time }) => [Number(id), Number(time)]));
  }

  /**
   * The running tasks. Each one has a mark in Cattr: a record of one second, right before the start, with a set of
   * activity values that no other client writes. It is how the devices of a person know what the others are doing.
   */
  async marks() {
    const where = { user_id: ['=', this.#userId], mouse_fill: ['=', 100], keyboard_fill: ['=', 100] };
    const records = await this.#call('time-intervals/list', { where, with: ['task.project'] });
    return records
      .filter((record) => record.activity_fill === null)
      .map((record) => ({
        ...toRecord(record),
        name: record.task?.task_name ?? '',
        project: record.task?.project?.name ?? '',
        projectId: record.task?.project?.id,
      }))
      .filter(({ from, to }) => to - from === SECOND)
      .map(withStart);
  }

  async mark(taskId, startedAt) {
    const from = startedAt - 2 * SECOND;
    const mark = await this.#create(taskId, from, from + SECOND, { mouse_fill: 100, keyboard_fill: 100 });
    if (mark.from === from) return withStart(mark);
    // Between a change of time zone in the panel and its next restart, Cattr answers with the wrong times.
    await this.remove(mark.id);
    throw new CattrError('refused', { code: 'time-zone' });
  }

  record(taskId, from, to) {
    return this.#create(taskId, from, to);
  }

  async #create(taskId, from, to, more) {
    const body = { task_id: taskId, user_id: this.#userId, start_at: iso(from), end_at: iso(to), ...more };
    return toRecord(await this.#call('time-intervals/create', body));
  }

  /** Another device may have removed it before, or be doing it right now. */
  async remove(id) {
    try {
      await this.#call('time-intervals/remove', { id });
    } catch (error) {
      const gone = GONE.includes(error.code) || 'id' in error.fields;
      if (!gone) throw error;
    }
  }

  /** The records of the user that take some second of the stretch. */
  async records(from, to) {
    // The server compares the hours of its own time zone. With a day to spare, nothing is left out.
    const where = {
      user_id: ['=', this.#userId],
      start_at: ['<=', iso(to + DAY)],
      end_at: ['>=', iso(from - DAY)],
    };
    const records = (await this.#call('time-intervals/list', { where })).map(toRecord);
    return records.filter((record) => record.from <= to && record.to >= from);
  }

  async lastRecord() {
    const query = { where: { user_id: ['=', this.#userId] }, orderBy: ['start_at', 'desc'], limit: 1 };
    const [record] = await this.#call('time-intervals/list', query);
    return record && toRecord(record);
  }

  /**
   * Whether two tasks can have records at the same time. Asks for a record that Cattr always refuses, because its
   * task and its activity do not exist, at a time that is already taken. The refusal tells whether the time would
   * be a problem too, and nothing is stored.
   */
  async acceptsOverlap({ from, to }) {
    try {
      const stored = await this.#create(0, from, to, { activity_fill: 101 });
      await this.remove(stored.id);
    } catch (error) {
      if (error.kind !== 'refused') throw error;
      return 'activity_fill' in error.fields && !error.overlaps;
    }
    return true;
  }
}
