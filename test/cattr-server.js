import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

/**
 * A small Cattr, with the part of the API that the app uses and the same answers as version 4.5.
 * `simultaneous` tells whether two tasks may have records at the same time.
 */
export async function startCattr({ simultaneous = true, port = 0 } = {}) {
  const cattr = {
    simultaneous,
    users: [
      { id: 2, full_name: 'Ana Souza', email: 'ana@example.org', password: 'secret' },
      { id: 3, full_name: 'Leo Prado', email: 'leo@example.org', password: 'secret' },
    ],
    projects: { 1: 'Website', 2: 'Internal tools' },
    /** Projects that everybody sees and where nobody may create tasks. */
    closedProjects: [],
    tasks: [
      { id: 1, name: 'Review the checkout flow', project: 1, open: true, users: [2] },
      { id: 2, name: 'Write the API tests', project: 1, open: true, users: [2] },
      { id: 3, name: 'Fix the mobile menu', project: 1, open: true, users: [2] },
      { id: 4, name: 'Update the deploy script', project: 2, open: true, users: [2, 3] },
      { id: 5, name: 'Read the server logs', project: 2, open: true, users: [2] },
      { id: 6, name: 'Old closed task', project: 2, open: false, users: [2] },
    ],
    records: [],
    tokens: new Map(),
    requests: [],
    /** Added to the times of the answers, as Cattr does between a change of time zone and its restart. */
    shift: 0,
    /**
     * Receives the path. `drop` closes the connection before the work and `lose` after it. `race` takes the time for
     * free, as when Cattr is still storing another record. A number is a status to answer, and a list has the status
     * and the code. `page` is what a proxy shows with Cattr down.
     */
    trouble: () => undefined,
    /** Receives the path. The answer, which is ready by then, waits for the promise that it returns. */
    hold: () => undefined,
    /** The records of a user, without the removed ones, as `[task, from, to]` in seconds since `zero`. */
    history: (zero, userId = 2) =>
      cattr.records
        .filter((record) => !record.removed && record.user_id === userId)
        .map(({ task_id, from, to }) => [task_id, (from - zero) / 1000, (to - zero) / 1000]),
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))),
  };

  const show = (record, relations) => {
    const task = cattr.tasks.find(({ id }) => id === record.task_id);
    const time = (value) => new Date(value + cattr.shift).toISOString().replace('Z', '000Z');
    return {
      id: record.id,
      task_id: record.task_id,
      user_id: record.user_id,
      start_at: time(record.from),
      end_at: time(record.to),
      activity_fill: record.activity_fill ?? null,
      mouse_fill: record.mouse_fill ?? null,
      keyboard_fill: record.keyboard_fill ?? null,
      ...(relations?.includes('task.project') && {
        task: showTask(task),
      }),
    };
  };
  const showTask = ({ id, name, project }) => ({
    id,
    task_name: name,
    project: { id: project, name: cattr.projects[project] },
  });
  const invalid = (fields) => [
    422,
    { code: 'validation_failed', message: 'The given data failed to pass validation.', fields },
  ];
  const compare = { '=': (a, b) => a === b, '<=': (a, b) => a <= b, '>=': (a, b) => a >= b };

  const routes = {
    'auth/login'({ email, password }) {
      const user = cattr.users.find((one) => one.email === email && one.password === password);
      if (!user) return [401, { code: 'authorization.unauthorized', message: 'Not authorized' }];
      const token = randomUUID();
      cattr.tokens.set(token, user.id);
      const { password: _, ...visible } = user;
      return [200, { access_token: token, token_type: 'bearer', user: visible }];
    },
    'auth/logout'(body, userId, token) {
      cattr.tokens.delete(token);
      return [204];
    },
    'tasks/list'({ where }) {
      const [, ids] = where.id ?? [];
      const [, [userId]] = where['users.id'] ?? [undefined, []];
      const wanted = (task) => (ids ? ids.includes(task.id) : task.open && task.users.includes(userId));
      return [200, cattr.tasks.filter(wanted).map(showTask)];
    },
    'tasks/create'({ project_id: project, task_name: name, description, users = [], status_id: status }) {
      const fields = {};
      if (!(project in cattr.projects)) fields.project_id = ['The selected project id is invalid.'];
      if (!name?.trim()) fields.task_name = ['The task name field is required.'];
      if (description === '') fields.description = ['The description must be a string.'];
      if (Object.keys(fields).length) return invalid(fields);
      if (cattr.closedProjects.includes(project)) {
        return [403, { code: 'authorization.forbidden', message: 'This action is unauthorized' }];
      }
      const id = Math.max(...cattr.tasks.map((task) => task.id)) + 1;
      cattr.tasks.push({ id, name: name.trim(), project, open: status === 1, users, description });
      return [200, { id, task_name: name.trim(), project_id: project, status_id: status }];
    },
    'projects/list': () => [
      200,
      Object.entries(cattr.projects).map(([id, name]) => ({ id: Number(id), name, source: 'internal' })),
    ],
    'statuses/list': () => [200, [{ id: 1, name: 'Open', active: true, order: 1 }]],
    'time-intervals/list'({ where = {}, with: relations, orderBy, limit }, userId) {
      const value = (record, field) =>
        ({ start_at: record.from, end_at: record.to })[field] ?? record[field] ?? null;
      const wanted = (field, text) => (field.endsWith('_at') ? Date.parse(text) : text);
      let records = cattr.records.filter(
        (record) =>
          !record.removed &&
          record.user_id === userId &&
          Object.entries(where).every(([field, [operator, text]]) =>
            compare[operator](value(record, field), wanted(field, text)),
          ),
      );
      if (orderBy) records = records.toSorted((a, b) => b.from - a.from);
      return [200, records.slice(0, limit).map((record) => show(record, relations))];
    },
    'time-intervals/create'(body, userId, token, trouble) {
      const [from, to] = [Date.parse(body.start_at), Date.parse(body.end_at)];
      const fields = {};
      if (!cattr.tasks.some(({ id }) => id === body.task_id)) {
        fields.task_id = ['The selected task id is invalid.'];
      }
      if (!(from < to)) fields.end_at = ['The end at must be a date after start at.'];
      const taken = cattr.records.some(
        (record) =>
          !record.removed &&
          record.user_id === body.user_id &&
          (!cattr.simultaneous || record.task_id === body.task_id) &&
          record.from <= to &&
          record.to >= from,
      );
      if (taken && trouble !== 'race') fields.end_at = ['The time for this interval already exists.'];
      if (body.activity_fill > 100) fields.activity_fill = ['The activity fill must be between 0 and 100.'];
      if (Object.keys(fields).length) return invalid(fields);
      const record = { ...body, id: cattr.records.length + 1, user_id: userId, from, to };
      cattr.records.push(record);
      return [200, show(record)];
    },
    'time-intervals/remove'({ id }) {
      const record = cattr.records.find((one) => one.id === id);
      if (!record) return invalid({ id: ['The selected id is invalid.'] });
      if (record.removed) return [409, { code: 'interval_already_deleted', message: null }];
      record.removed = true;
      return [204];
    },
    'time/tasks'({ user_id, start_at, end_at }) {
      const [start, end] = [Date.parse(start_at), Date.parse(end_at)];
      const times = new Map();
      for (const { removed, user_id: owner, task_id: id, from, to } of cattr.records) {
        if (removed || owner !== user_id || from < start || to > end) continue;
        times.set(id, (times.get(id) ?? 0) + (to - from) / 1000);
      }
      return [200, { tasks: [...times].map(([id, time]) => ({ id, user_id, time })) }];
    },
  };

  const server = createServer(async (request, response) => {
    let text = '';
    try {
      for await (const chunk of request) text += chunk;
    } catch {
      return; // The page closed in the middle of the request.
    }
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization,content-type,x-paginate',
    };
    if (request.method === 'OPTIONS') return response.writeHead(204, cors).end();
    const answer = ([status, data]) => {
      response.writeHead(status, { ...cors, 'content-type': 'application/json' });
      const success = status < 300;
      response.end(
        status === 204 ? '' : JSON.stringify({ status, success, [success ? 'data' : 'error']: data }),
      );
    };

    const path = request.url.replace('/api/', '');
    const body = JSON.parse(text || '{}');
    cattr.requests.push({ path, body });
    const trouble = cattr.trouble(path, body);
    if (trouble === 'drop') return request.socket.destroy();
    if (trouble === 'page') return response.writeHead(502, cors).end('<h1>Bad gateway</h1>');
    if (typeof trouble === 'number') return answer([trouble, { code: 'http.request', message: 'Trouble' }]);
    if (Array.isArray(trouble)) return answer([trouble[0], { code: trouble[1], message: 'Trouble' }]);

    if (path === 'status') return answer([200, { cattr: true, version: '4.5.0' }]);
    const token = request.headers.authorization?.replace('Bearer ', '');
    const userId = cattr.tokens.get(token);
    if (path !== 'auth/login' && !userId) {
      return answer([401, { code: 'authorization.unauthorized', message: 'Not authorized' }]);
    }
    const result = routes[path]?.(body, userId, token, trouble) ?? [404, { code: 'http.request.not_found' }];
    if (trouble === 'lose') return request.socket.destroy();
    await cattr.hold(path);
    answer(result);
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  cattr.address = `http://127.0.0.1:${server.address().port}`;
  return cattr;
}
