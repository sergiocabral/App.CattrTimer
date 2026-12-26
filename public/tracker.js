import { MINUTE, SECOND, splitByDay, startOfDay, subtract, toSecond } from './time.js';

/** Between the end of a record and a start whose mark fits after it. */
const GAP = 3 * SECOND;
/** A start may move a little after its click to find room for the mark. A stop clicked meanwhile counts for it. */
const TOLERANCE = 5 * GAP;
const DAY = 86_400 * SECOND;

/** A stop that waited for the connection does not end what another device started after it. */
const covers = ({ at, since = 0 }, { startedAt }) => startedAt <= Math.max(at, since) + TOLERANCE;

/**
 * Which tasks are running and for how long. The marks in Cattr are what all the devices share. A click counts on
 * the screen right away and waits in the outbox until it gets there, with the time when it was given. The store has
 * all that is known, so that the windows of a browser always show the same and the app opens without connection.
 */
export class Tracker extends EventTarget {
  online = true;

  #cattr;
  #store;
  #now;
  #lock;
  #asked;
  #sent = new Set();
  #current = Promise.resolve();
  #next;

  /** `lock` runs a job while no other window does the same. */
  constructor({ cattr, store, now = Date.now, lock = (job) => job() }) {
    super();
    this.#cattr = cattr;
    this.#store = store;
    this.#now = now;
    this.#lock = lock;
  }

  get tasks() {
    return this.#store.get('tasks') ?? [];
  }

  /** Tasks with time today that are not in the list anymore, closed in the panel for example. */
  get others() {
    return this.#store.get('others') ?? [];
  }

  /** The projects that may receive a new task. */
  get projects() {
    return this.#store.get('projects') ?? [];
  }

  /** Whether the server accepts tasks at the same time. Unknown until there is a record to ask about. */
  get simultaneous() {
    return this.#store.get('simultaneous');
  }

  /** The marks and the seconds of a day, as Cattr had them at some moment. */
  get #reading() {
    return this.#store.get('reading') ?? { marks: [], totals: { day: 0, seconds: [] } };
  }

  /** The clicks that did not reach Cattr stay. */
  forget() {
    for (const key of ['tasks', 'others', 'projects', 'simultaneous', 'reading']) this.#store.set(key);
  }

  #changed() {
    this.dispatchEvent(new Event('change'));
  }

  start(taskId, at = this.#now()) {
    this.#store.add('outbox', { type: 'start', taskId, at: toSecond(at) });
    this.#changed();
    return this.sync();
  }

  stop(taskIds, at = this.#now()) {
    const { running } = this.state();
    for (const taskId of taskIds) {
      // The clock of the device that started the task may be ahead of this one.
      const since = running.get(taskId)?.startedAt;
      if (since) this.#store.add('outbox', { type: 'stop', taskId, at: toSecond(at), since });
    }
    this.#changed();
    return this.sync();
  }

  /** The clicks that have not reached Cattr yet. */
  get #clicks() {
    return this.#store.list('outbox').filter(([key]) => !this.#sent.has(key));
  }

  get waiting() {
    return this.#clicks.length;
  }

  /** The running tasks and the seconds of today, as if every click had already reached Cattr. */
  state(now = this.#now()) {
    const today = startOfDay(now);
    const { marks, totals } = this.#reading;
    const { simultaneous } = this;
    const seconds = new Map(totals.day === today ? totals.seconds : []);
    const running = new Map();
    const count = (taskId, from, to) => {
      const time = Math.floor((to - Math.max(from, today)) / SECOND);
      if (time > 0) seconds.set(taskId, (seconds.get(taskId) ?? 0) + time);
    };
    const stop = (click) => {
      const run = running.get(click.taskId);
      if (!run || !covers(click, run)) return;
      count(click.taskId, run.startedAt, click.at);
      running.delete(click.taskId);
    };

    for (const { id, taskId, startedAt, name, project, projectId } of marks) {
      // With two marks for the same task, given by two devices, the first one counts.
      if (running.get(taskId)?.startedAt <= startedAt) continue;
      const own = Boolean(this.#store.get(`own.${id}`));
      running.set(taskId, { startedAt, name, project, projectId, own });
    }
    for (const [, click] of this.#store.list('outbox')) {
      const { type, taskId, at } = click;
      if (type === 'stop') stop(click);
      else if (!running.has(taskId)) {
        if (simultaneous === false) for (const other of [...running.keys()]) stop({ taskId: other, at });
        running.set(taskId, { startedAt: at, own: true });
      }
    }
    for (const [taskId, { startedAt }] of running) count(taskId, startedAt, now);
    return { running, seconds, total: [...seconds.values()].reduce((sum, time) => sum + time, 0) };
  }

  /** Reads the list of tasks and all the rest. */
  async load() {
    await this.#attempt(async () => this.#store.set('tasks', await this.#cattr.tasks()));
    await this.sync();
    await this.#attempt(async () => {
      const taken = this.#reading.marks[0] ?? (await this.#cattr.lastRecord());
      if (taken) await this.#askAboutOverlap(taken);
    });
    this.#changed();
  }

  async loadProjects() {
    const projects = await this.#insist(() => this.#cattr.projects());
    this.#store.set('projects', projects);
    return projects;
  }

  /**
   * Creates a task and returns its id. If the person already has an open task with this name in this project, it is
   * that one: nobody could tell the two apart, and it is what a try whose answer got lost leaves behind.
   */
  async create(task) {
    const isIt = ({ name, projectId }) => name === task.name && projectId === task.projectId;
    const find = async () => (await this.#insist(() => this.#cattr.tasks())).find(isIt)?.id;
    let id = await find();
    try {
      id ??= await this.#insist(() => this.#cattr.createTask(task));
    } catch (error) {
      if (error.kind === 'refused') throw error;
      id = await find();
      if (!id) throw error;
    }
    const { name, project, projectId } = task;
    this.#store.set('tasks', [
      ...this.tasks.filter((one) => one.id !== id),
      { id, name, project, projectId },
    ]);
    this.#changed();
    return id;
  }

  /** For what the person is waiting for: they see the failure, instead of another try later. */
  async #insist(job) {
    try {
      return await job();
    } catch (error) {
      if (error.kind === 'denied') this.dispatchEvent(new Event('denied'));
      throw error;
    }
  }

  /** Sends the clicks and reads what is running. Calls during a turn share the next one. */
  sync() {
    this.#next ??= this.#current.then(async () => {
      this.#next = undefined;
      this.#current = this.#attempt(() => this.#exchange());
      await this.#current;
      this.#changed();
    });
    return this.#next;
  }

  async #attempt(job) {
    try {
      await job();
      this.online = true;
    } catch (error) {
      if (!error.kind) console.error(error);
      if (error.kind === 'denied') this.dispatchEvent(new Event('denied'));
      else this.online = false;
    }
  }

  async #exchange() {
    if (this.waiting) await this.#lock(() => this.#send());
    const at = this.#now();
    const day = startOfDay(at);
    const [marks, totals] = await Promise.all([
      this.#cattr.marks(),
      this.#cattr.totals(day, startOfDay(day, 1) - SECOND),
    ]);
    // The second of each mark is not work.
    for (const { taskId, from } of marks) if (from >= day) totals.set(taskId, totals.get(taskId) - 1);
    // A reading that began later, in another window, knows of clicks that this one may have missed.
    const later = this.#reading.at > at && this.#reading.at <= this.#now();
    const seconds = [...totals].filter(([, time]) => time > 0);
    if (!later) this.#store.set('reading', { at, marks, totals: { day, seconds } });

    // Only now, with their result known in every window, the clicks can go.
    for (const key of this.#sent) this.#store.set(key);
    this.#sent.clear();
    for (const [key, since] of this.#store.list('own')) {
      const known = marks.some(({ id }) => key === `own.${id}`);
      if (!known && this.#now() - since > DAY) this.#store.set(key);
    }
    await this.#nameOthers(seconds.map(([taskId]) => taskId));
  }

  /** Finds out what the tasks with time today that are not in the list are called. */
  async #nameOthers(withTime) {
    const open = new Set(this.tasks.map(({ id }) => id));
    const others = this.others.filter(({ id }) => withTime.includes(id) && !open.has(id));
    const missing = withTime.filter((id) => !open.has(id) && !others.some((task) => task.id === id));
    if (missing.length) {
      const found = await this.#cattr.tasksById(missing).catch((error) => {
        if (error.kind !== 'refused') throw error;
        return [];
      });
      const unknown = (id) => ({ id, name: `#${id}`, project: '' });
      others.push(...missing.map((id) => found.find((task) => task.id === id) ?? unknown(id)));
    }
    this.#store.set('others', others.length ? others : undefined);
  }

  async #send() {
    const clicks = this.#clicks; // Another window may have sent them while this one waited.
    let marks = clicks.length ? await this.#cattr.marks() : [];
    for (const [key, click] of clicks) {
      marks = await this.#deliver(click, marks);
      this.#sent.add(key);
    }
  }

  /**
   * Does the click in Cattr. Like `#start` and `#stop`, receives the marks that are there and returns the ones that
   * stay. Doing it twice is harmless, and that is what happens when the answer to the first time gets lost.
   */
  async #deliver(click, marks, tries = 4) {
    try {
      return await (click.type === 'start' ? this.#start(click, marks) : this.#stop(click, marks));
    } catch (error) {
      if (error.kind === 'failed' && tries > 1) {
        // Cattr fails when two devices write at the same moment.
        await new Promise((resolve) => setTimeout(resolve, 200 + 400 * Math.random()));
        return this.#deliver(click, await this.#cattr.marks(), tries - 1);
      }
      if (error.kind !== 'refused') throw error;
      const { type, taskId } = click;
      this.#store.add('notices', {
        type: 'refused',
        click: type,
        taskId,
        code: error.code,
        reason: error.reason,
      });
      return this.#cattr.marks();
    }
  }

  async #start({ taskId, at }, marks) {
    const running = marks.find((mark) => mark.taskId === taskId && mark.startedAt <= at);
    if (running) {
      if (running.startedAt === at) this.#own(running);
      return marks;
    }
    const mark = await this.#mark(taskId, at);
    this.#own(mark);
    const together = marks.some((other) => other.taskId !== taskId);
    if (together || this.simultaneous === undefined) await this.#askAboutOverlap(mark);
    return this.simultaneous === false ? this.#leaveOne() : [...marks, mark];
  }

  /** Right after a stop, the record of the task is where the mark would be. A few seconds later it fits. */
  async #mark(taskId, at) {
    for (let startedAt = at; ; startedAt += GAP) {
      try {
        return await this.#cattr.mark(taskId, startedAt);
      } catch (error) {
        if (!error.overlaps || startedAt - at >= TOLERANCE) throw error;
      }
    }
  }

  #own(mark) {
    this.#store.set(`own.${mark.id}`, this.#now());
  }

  /** The answer is good for a while: it only changes if someone changes the server. */
  async #askAboutOverlap(taken) {
    if (this.#now() - this.#asked < 10 * MINUTE) return;
    this.#store.set('simultaneous', await this.#cattr.acceptsOverlap(taken));
    this.#asked = this.#now();
  }

  /** On a server that accepts one task at a time, the last one to start goes on and the others end there. */
  async #leaveOne() {
    let marks = await this.#cattr.marks(); // With what another device may have started at the same moment.
    const last = marks.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
    for (const { taskId } of marks) {
      if (taskId !== last.taskId) marks = await this.#stop({ taskId, at: last.startedAt - GAP }, marks);
    }
    return marks;
  }

  async #stop(click, marks) {
    const ended = marks
      .filter((mark) => mark.taskId === click.taskId && covers(click, mark))
      .sort((a, b) => a.startedAt - b.startedAt);
    if (!ended.length) return marks;
    const [first, ...repeated] = ended;
    for (const mark of repeated) await this.#cattr.remove(mark.id);
    for (const piece of splitByDay(first.startedAt, click.at)) await this.#record(click.taskId, piece);
    await this.#cattr.remove(first.id);
    return marks.filter((mark) => !ended.includes(mark));
  }

  async #record(taskId, piece) {
    let mine;
    try {
      mine = await this.#cattr.record(taskId, piece.from, piece.to);
    } catch (error) {
      if (!error.overlaps) throw error;
    }
    // Part of this time may already belong to the task: another device stopped it too, or an answer got lost. Cattr
    // refuses the second record, except when both arrive at the same moment. Then the first one stays.
    const records = await this.#cattr.records(piece.from, piece.to);
    const same = records.filter(({ id, taskId: owner }) => owner === taskId && id < (mine?.id ?? Infinity));
    if (mine) {
      if (!same.length) return;
      await this.#cattr.remove(mine.id);
    }
    const others = records.filter((record) => record.taskId !== taskId);
    for (const free of subtract(piece, same)) {
      try {
        await this.#cattr.record(taskId, free.from, free.to);
      } catch (error) {
        if (!error.overlaps || !others.length) throw error;
        // This server accepts one task at a time, and another one has part of this time. The person has to know.
        for (const rest of subtract(free, others)) await this.#cattr.record(taskId, rest.from, rest.to);
        for (const { from, to } of others) {
          const lost = { from: Math.max(from, free.from), to: Math.min(to, free.to) };
          if (lost.from < lost.to) this.#store.add('notices', { type: 'overlap', taskId, ...lost });
        }
      }
    }
  }
}
