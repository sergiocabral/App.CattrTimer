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
    /** The groups of the projects, each one after its parent, as in `{ id: 1, name: 'Customers', parent: null }`. */
    groups: [],
    /** The group of each project that is in one. */
    groupOf: {},
    /** Projects that everybody sees and where nobody may create tasks. */
    closedProjects: [],
    /** Who manages the projects. In Cattr, only they change a task that is there. */
    managers: [2],
    /** Who may add time by hand. */
    byHand: [2],
    statuses: [
      { id: 1, name: 'Open', active: true, order: 1 },
      { id: 2, name: 'Closed', active: false, order: 2 },
    ],
    tasks: [
      { id: 1, name: 'Review the checkout flow', project: 1, open: true, users: [2] },
      { id: 2, name: 'Write the API tests', project: 1, open: true, users: [2] },
      { id: 3, name: 'Fix the mobile menu', project: 1, open: true, users: [2] },
      { id: 4, name: 'Update the deploy script', project: 2, open: true, users: [2, 3] },
      { id: 5, name: 'Read the server logs', project: 2, open: true, users: [2] },
      { id: 6, name: 'Old closed task', project: 2, open: false, users: [2] },
    ],
    /** Counts the changes of the tasks, which the list of the closed ones is ordered by. */
    changes: 0,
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
    /** Receives the path and the body. The answer, which is ready by then, waits for the promise that it returns. */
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
      is_manual: Boolean(record.is_manual),
      ...(relations?.includes('task.project') && {
        task: showTask(task),
      }),
    };
  };
  const statusOf = (task) => task.status ?? (task.open === undefined ? null : task.open ? 1 : 2);
  const mayChange = (userId) => cattr.managers.includes(userId);
  const showTask = (task, relations = ['project'], userId = 0) => ({
    id: task.id,
    task_name: task.name,
    project_id: task.project,
    description: task.description ?? null,
    status_id: statusOf(task),
    priority_id: task.priority ?? 2,
    due_date: task.due ? `${task.due}T00:00:00.000000Z` : null,
    ...(relations.includes('project') && {
      project: { id: task.project, name: cattr.projects[task.project] },
    }),
    ...(relations.includes('can') && { can: { update: mayChange(userId), destroy: mayChange(userId) } }),
  });
  const forbidden = [403, { code: 'authorization.forbidden', message: 'This action is unauthorized' }];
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
    'tasks/list'({ where = {}, with: relations, search, orderBy, limit, offset }, userId) {
      const [, ids] = where.id ?? [];
      const [, [assigned] = []] = where['users.id'] ?? [];
      const [, active] = where['status.active'] ?? [];
      const [, projects] = where.project_id ?? [];
      const piece = search?.query.toLowerCase();
      const text = ({ name, project: id }) =>
        [name, search.fields.includes('project.name') ? cattr.projects[id] : ''].join('\n').toLowerCase();
      let tasks = cattr.tasks.filter(
        (task) =>
          (!ids || ids.includes(task.id)) &&
          (assigned === undefined || task.users.includes(assigned)) &&
          (active === undefined || task.open === Boolean(active)) &&
          (!projects || projects.includes(task.project)) &&
          (!piece || text(task).includes(piece)),
      );
      // Only the order that the app asks for: the last one to change first.
      if (orderBy) tasks = tasks.toSorted((a, b) => (b.changed ?? 0) - (a.changed ?? 0) || b.id - a.id);
      if (offset !== undefined && limit === undefined) {
        return [500, { code: '42000', message: 'SQLSTATE[42000]: Syntax error or access violation' }];
      }
      if (limit !== undefined) tasks = tasks.slice(offset ?? 0, (offset ?? 0) + limit);
      return [200, tasks.map((task) => showTask(task, relations, userId))];
    },
    'tasks/show'({ id, with: relations = [] }, userId) {
      const task = cattr.tasks.find((one) => one.id === id);
      // Cattr says the same of a task that does not exist and of one that the user may not see.
      return task ? [200, showTask(task, relations, userId)] : forbidden;
    },
    /** With the traps of Cattr: it wants the project, and forgets the priority and the due date that do not come. */
    'tasks/edit'(body, userId) {
      const task = cattr.tasks.find(({ id }) => id === body.id);
      const empty = (field) => field in body && !String(body[field] ?? '').trim();
      const fields = {};
      if (!task) fields.id = ['The selected id is invalid.'];
      if (empty('task_name')) fields.task_name = ['The task name field is required.'];
      if (empty('description')) fields.description = ['The description must be a string.'];
      if ('status_id' in body && !cattr.statuses.some(({ id }) => id === body.status_id)) {
        fields.status_id = ['The selected status id is invalid.'];
      }
      if ('project_id' in body && !(body.project_id in cattr.projects)) {
        fields.project_id = ['The selected project id is invalid.'];
      }
      if (Object.keys(fields).length) return invalid(fields);
      const moved = 'project_id' in body && body.project_id !== task.project;
      if (!mayChange(userId) || (moved && cattr.closedProjects.includes(body.project_id))) return forbidden;
      if (!body.priority_id && !('project_id' in body)) {
        return [500, { code: 0, message: 'Undefined array key "project_id"' }];
      }
      task.priority = body.priority_id || 1;
      task.due = body.due_date ? body.due_date.slice(0, 10) : undefined;
      if ('project_id' in body) task.project = body.project_id;
      if ('task_name' in body) task.name = body.task_name.trim();
      if ('description' in body) task.description = body.description;
      if ('status_id' in body) {
        task.status = body.status_id;
        task.open = cattr.statuses.find(({ id }) => id === body.status_id).active;
      }
      task.changed = ++cattr.changes;
      return [200, showTask(task, [])];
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
      const open = cattr.statuses.find((one) => one.id === status)?.active;
      const changed = ++cattr.changes;
      cattr.tasks.push({
        id,
        name: name.trim(),
        project,
        open,
        status,
        users,
        description,
        priority: 1,
        changed,
      });
      return [200, { id, task_name: name.trim(), project_id: project, status_id: status }];
    },
    'projects/list': () => [
      200,
      Object.entries(cattr.projects).map(([id, name]) => ({
        id: Number(id),
        name,
        source: 'internal',
        group: cattr.groupOf[id] ?? null,
      })),
    ],
    'project-groups/list': () => [
      200,
      cattr.groups.map(({ id, name, parent = null }) => ({ id, name, parent_id: parent })),
    ],
    'priorities/list': () => [200, ['Low', 'Normal', 'High'].map((name, index) => ({ id: index + 1, name }))],
    'statuses/list'({ where = {}, limit }) {
      const [, active] = where.active ?? [];
      const wanted = cattr.statuses
        .filter((status) => active === undefined || status.active === Boolean(active))
        .toSorted((a, b) => a.order - b.order);
      return [200, wanted.slice(0, limit)];
    },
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
      if (body.is_manual && !cattr.byHand.includes(userId)) return forbidden;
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
    await cattr.hold(path, body);
    answer(result);
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  cattr.address = `http://127.0.0.1:${server.address().port}`;
  return cattr;
}
