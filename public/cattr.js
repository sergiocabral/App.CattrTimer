import { DAY, SECOND } from './time.js';

/** All that the timer asks from a Cattr server. Written for Cattr 4.5. */

const PATIENCE = 15 * SECOND;
const GONE = ['interval_already_deleted', 'page_not_found'];
/** How many records tell which tasks were the last ones in use. */
const LATEST = 100;
/** The own computer and the numbers of the local networks. */
const PRIVATE = /^(localhost$|\[::1\]|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** The names that only exist inside a network. No public address ends like them. */
const INTERNAL =
  /^[^.]+$|\.(local|localhost|localdomain|intranet|internal|private|corp|home|lan|home\.arpa)$/;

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
  ...(record.is_manual && { byHand: true }),
});

const toTask = ({ id, task_name, project, can }) => ({
  id,
  name: task_name,
  project: project?.name ?? '',
  projectId: project?.id,
  // In Cattr, only who manages the project or the whole server may change a task.
  ...(can?.update === false && { locked: true }),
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
    return (await this.#call('tasks/list', { where, with: ['project', 'can'] })).map(toTask);
  }

  /**
   * The closed tasks assigned to the user, the last one to change first: `limit` of them, after the first `offset`.
   * `words` is a piece of the name of the task or of its project, and `projectIds` leaves only some projects. `more`
   * tells that there are others after these.
   */
  async closedTasks({ words, projectIds, limit = 50, offset = 0 } = {}) {
    const where = {
      'users.id': ['=', [this.#userId]],
      'status.active': ['=', 0],
      ...(projectIds && { project_id: ['in', projectIds] }),
    };
    const tasks = await this.#call('tasks/list', {
      where,
      with: ['project', 'can'],
      orderBy: ['updated_at', 'desc'],
      limit: limit + 1, // One more tells whether the list goes on. Without a limit, Cattr fails with an offset.
      offset,
      ...(words && { search: { query: words, fields: ['task_name', 'project.name'] } }),
    });
    return {
      tasks: tasks.slice(0, limit).map((task) => ({ ...toTask(task), closed: true })),
      more: tasks.length > limit,
    };
  }

  /** A task as it is right now, with its description. */
  async task(id) {
    const task = await this.#show(id, ['project', 'can']);
    return { ...toTask(task), description: task.description ?? '' };
  }

  async #show(id, relations = []) {
    try {
      return await this.#call('tasks/show', { id, with: relations });
    } catch (error) {
      // Cattr says of a task that does not exist anymore what it says of one that the user may not see.
      if (error.code !== 'authorization.forbidden') throw error;
      throw new CattrError('refused', { code: 'task-gone' });
    }
  }

  #listById(ids) {
    return this.#call('tasks/list', { where: { id: ['in', ids] }, with: ['project', 'can'] });
  }

  /** Any tasks that the user may see, open or not. */
  async tasksById(ids) {
    return (await this.#listById(ids)).map(toTask);
  }

  /** The same, each one with its description. */
  async describedTasks(ids) {
    return (await this.#listById(ids)).map((task) => ({
      ...toTask(task),
      description: task.description ?? '',
    }));
  }

  /** The projects where a task may be created. Cattr hides the ones that the user does not take part in. */
  async projects() {
    const projects = await this.#call('projects/list', { where: { source: ['=', 'internal'] } });
    return projects.map(({ id, name, group }) => ({ id, name, ...(group && { group }) }));
  }

  /** The groups of projects, each one after the group that it is in, which is its `parent`. */
  async groups() {
    try {
      const groups = await this.#call('project-groups/list', {});
      return groups.map(({ id, name, parent_id: parent }) => ({ id, name, ...(parent && { parent }) }));
    } catch (error) {
      if (error.kind !== 'refused') throw error;
      return []; // Who may not see the groups still has the projects.
    }
  }

  /** Stores an open task for the user. Cattr takes one without a status too, and then no list shows it. */
  async createTask({ name, projectId, description }) {
    const { id } = await this.#call('tasks/create', {
      project_id: projectId,
      task_name: name,
      users: [this.#userId],
      status_id: await this.#firstStatus(1),
      ...(description && { description }), // An empty one is refused.
    });
    return id;
  }

  /** The first status of the panel that leaves a task open, or closed. */
  async #firstStatus(active) {
    const first = { where: { active: ['=', active] }, orderBy: ['order'], limit: 1 };
    const [status] = await this.#call('statuses/list', first);
    return status?.id;
  }

  /**
   * Changes a task and returns the status that it had. Cattr fails if the project does not come with the change, and
   * it forgets the priority and the due date that do not come: so they are read first and go back as they are.
   * `change` receives the task as it was read.
   */
  async #change(id, change) {
    const task = await this.#show(id);
    await this.#call('tasks/edit', {
      id,
      project_id: task.project_id,
      priority_id: task.priority_id,
      ...(task.due_date && { due_date: task.due_date }),
      ...change(task),
    });
    return task.status_id;
  }

  /** Closes a task, with the first closed status of the panel. Returns the status to open it again as it was. */
  async closeTask(id) {
    const status = await this.#firstStatus(0);
    if (!status) throw new CattrError('refused', { code: 'no-closed-status' });
    return this.#change(id, () => ({ status_id: status }));
  }

  /** Opens a task again, with the status that it had or with the first open one of the panel. */
  async reopenTask(id, status) {
    const open = status ?? (await this.#firstStatus(1));
    if (!open) throw new CattrError('refused', { code: 'no-open-status' });
    await this.#change(id, () => ({ status_id: open }));
  }

  /**
   * Changes what is given: the name, the project or the description, which Cattr does not accept empty. A function in
   * the place of the description makes the new one from the one that is there.
   */
  async editTask(id, { name, projectId, description }) {
    const write = typeof description === 'function' ? description : () => description;
    await this.#change(id, (task) => ({
      ...(name && { task_name: name }),
      ...(projectId && { project_id: projectId }),
      ...(description && { description: write(task.description ?? '') }),
    }));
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

  /** With `byHand`, the panel shows it as time that nobody counted, and Cattr tells who may add it. */
  record(taskId, from, to, byHand = false) {
    return this.#create(taskId, from, to, byHand && { is_manual: true });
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

  /** When each of the last tasks was in use, as the latest records tell: `[taskId, time]`. */
  async uses() {
    const query = { where: { user_id: ['=', this.#userId] }, orderBy: ['start_at', 'desc'], limit: LATEST };
    const uses = new Map();
    for (const record of await this.#call('time-intervals/list', query)) {
      const { taskId, to } = toRecord(record);
      uses.set(taskId, Math.max(to, uses.get(taskId) ?? 0));
    }
    return [...uses];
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
