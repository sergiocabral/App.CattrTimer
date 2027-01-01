import { CattrError } from './cattr.js';
import { addNotes, hasNotes, removeNotes } from './description.js';
import { DAY, MINUTE, SECOND, dayOf, splitByDay, startOfDay, subtract, toSecond } from './time.js';
import { longest, sameName } from './words.js';

/** Between the end of a record and a start whose mark fits after it. */
const GAP = 3 * SECOND;
/** A start may move a little after its click to find room for the mark. A stop clicked meanwhile counts for it. */
const TOLERANCE = 5 * GAP;
/** How many tasks it remembers the last use of. */
const USES = 100;

/** The mark that already does what a start asks for. */
const doneBy = (marks, { taskId, at }) =>
  marks.find((mark) => mark.taskId === taskId && mark.startedAt <= at + TOLERANCE);

/** A stop that waited for the connection does not end what another device started after it. */
const covers = ({ at, since = 0 }, { startedAt }) => startedAt <= Math.max(at, since) + TOLERANCE;

/** Whether a run left a record when it stopped. The time that someone added by hand may begin there too. */
const isOver = ({ taskId, startedAt }, records) =>
  records.some((record) => record.taskId === taskId && record.from === startedAt && !record.byHand);

/** When the next clicks end the run of a start, if the server accepts one task at a time. */
function endOf({ taskId }, next) {
  for (const { type, taskId: other, at } of next) {
    if (type === 'stop' && other === taskId) return at;
    if (type === 'start' && other !== taskId) return at - GAP;
  }
  return Infinity;
}

/**
 * Which tasks are running and for how long. The marks in Cattr are what all the devices share. A click counts on
 * the screen right away and waits in the outbox, with the time when it was given, until Cattr has it and a reading
 * shows it. The store has all that is known, so that the windows of a browser always show the same and the app opens
 * without waiting for Cattr.
 */
export class Tracker extends EventTarget {
  online = true;

  #cattr;
  #store;
  #now;
  #lock;
  #asked;
  #listing;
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

  /** Tasks used in the last day that are not in the list anymore, closed in the panel for example. */
  get others() {
    return this.#store.get('others') ?? [];
  }

  /** The projects that may receive a new task. */
  get projects() {
    return this.#store.get('projects') ?? [];
  }

  /** The groups of the projects, each one after the group that it is in, which is its `parent`. */
  get groups() {
    return this.#store.get('groups') ?? [];
  }

  /** When each task was last used, the most recent one first: `[taskId, time]`. */
  get #uses() {
    return this.#store.get('recent') ?? [];
  }

  /** Whether the server accepts tasks at the same time. Unknown until there is a record to ask about. */
  get simultaneous() {
    return this.#store.get('simultaneous');
  }

  /** The marks and the seconds of a day, as Cattr had them at some moment. */
  get #reading() {
    return this.#store.get('reading') ?? { marks: [], totals: { day: 0, seconds: [] } };
  }

  #changed() {
    this.dispatchEvent(new Event('change'));
  }

  start(taskId, at = this.#now()) {
    this.#forgetNotices(taskId);
    this.#store.add('outbox', { type: 'start', taskId, at: toSecond(at) });
    this.#changed();
    return this.sync();
  }

  /** With `drop`, their time is not recorded. */
  stop(taskIds, at = this.#now(), { drop } = {}) {
    const { running } = this.state();
    for (const taskId of taskIds) {
      this.#forgetNotices(taskId);
      // The clock of the device that started the task may be ahead of this one.
      const since = running.get(taskId)?.startedAt;
      if (since) this.#store.add('outbox', { type: 'stop', taskId, at: toSecond(at), since, drop });
    }
    this.#changed();
    return this.sync();
  }

  /** The way out of a run whose record Cattr refuses. */
  drop(taskId) {
    return this.stop([taskId], undefined, { drop: true });
  }

  /** The clicks that have not reached Cattr yet. */
  get #clicks() {
    return this.#store.list('outbox').filter(([, { sent }]) => !sent);
  }

  get waiting() {
    return this.#clicks.length;
  }

  /**
   * The running tasks, the seconds of today and the last moment when each task was `used`, as if every click had
   * already reached Cattr.
   */
  state(now = this.#now()) {
    const today = startOfDay(now);
    const { marks, totals } = this.#reading;
    const { simultaneous } = this;
    const seconds = new Map(totals.day === today ? totals.seconds : []);
    const running = new Map();
    const used = new Map(this.#uses);
    const use = (taskId, time) => used.set(taskId, Math.max(time, used.get(taskId) ?? 0));
    for (const taskId of seconds.keys()) use(taskId, today);
    const count = (taskId, from, to) => {
      const time = Math.floor((to - Math.max(from, today)) / SECOND);
      if (time > 0) seconds.set(taskId, (seconds.get(taskId) ?? 0) + time);
    };
    const stop = (click) => {
      const run = running.get(click.taskId);
      if (!run || !covers(click, run)) return;
      if (!click.drop) count(click.taskId, run.startedAt, click.at);
      use(click.taskId, click.at);
      running.delete(click.taskId);
    };

    for (const { id, taskId, startedAt, name, project, projectId } of marks) {
      const other = running.get(taskId);
      const own = Boolean(other?.own || this.#store.get(`own.${id}`));
      // With two marks for the same task, given by two devices, the first one counts.
      const first = other?.startedAt <= startedAt ? other : { startedAt, name, project, projectId };
      running.set(taskId, { ...first, own });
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
    for (const taskId of running.keys()) use(taskId, now);
    return { running, seconds, used, total: [...seconds.values()].reduce((sum, time) => sum + time, 0) };
  }

  /** Reads the list of tasks and all the rest. Returns whether the tasks and what is running came. */
  async load() {
    this.#listing = this.#attempt(async () => this.#store.set('tasks', await this.#cattr.tasks()));
    const projects = this.loadProjects().catch(() => {}); // Without an answer, the ones from before are good.
    const [listed, synced] = await Promise.all([this.#listing, this.sync()]);
    // With an old reading, the question would be about a time that is not taken anymore.
    const asked = synced && (await this.#attempt(() => this.#askAboutOverlap()));
    if (synced) await this.#readUses().catch(() => {});
    await projects;
    this.online = listed && asked;
    this.#changed();
    return this.online;
  }

  /** Reads the projects that may receive a new task, and their groups. */
  async loadProjects() {
    const [projects, groups] = await this.#insist(() =>
      Promise.all([this.#cattr.projects(), this.#cattr.groups()]),
    );
    this.#store.set('projects', projects);
    this.#store.set('groups', groups.length ? groups : undefined);
    return projects;
  }

  /** What the records tell is right, also about the ones that were deleted. What happened meanwhile goes on top. */
  async #readUses() {
    const asked = this.#now();
    const uses = await this.#cattr.uses();
    const later = this.#uses.filter(([, time]) => time >= asked);
    this.#store.set('recent', uses);
    this.#use(later);
    await this.#nameOthers();
  }

  #use(uses) {
    if (!uses.length) return;
    const all = new Map(this.#uses);
    for (const [taskId, time] of uses) all.set(taskId, Math.max(time, all.get(taskId) ?? 0));
    const sorted = [...all].sort(([, a], [, b]) => b - a);
    this.#store.set('recent', sorted.slice(0, USES));
  }

  /**
   * Creates a task and returns its `id`. If the person already has a task with this name in this project, it is that
   * one: nobody could tell the two apart, and it is what a try whose answer got lost leaves behind. A closed one opens
   * again, and `reused` tells it.
   */
  async create(task) {
    const isIt = ({ name, projectId }) => sameName(name, task.name) && projectId === task.projectId;
    const find = async () => (await this.#insist(() => this.#cattr.tasks())).find(isIt);
    let found = await find();
    const twin = found ? undefined : await this.#reopenTwin(task, isIt);
    found ??= twin;
    try {
      found ??= { ...task, id: await this.#insist(() => this.#cattr.createTask(task)) };
    } catch (error) {
      if (error.kind === 'refused') throw error;
      found = await find();
      if (!found) throw error;
    }
    this.#keep(() => this.#open(found));
    return { id: found.id, reused: Boolean(twin) };
  }

  /** The closed task that a new one would repeat, open again. Who may not change it gets another one. */
  async #reopenTwin({ name, projectId }, isIt) {
    // Cattr looks for one piece of text, and the name may differ in its spaces and in its capital letters.
    const query = { words: longest(name), projectIds: [projectId] };
    const { tasks } = await this.#insist(() => this.#cattr.closedTasks(query));
    const twin = tasks.find(isIt);
    if (!twin || twin.locked) return undefined;
    try {
      await this.#insist(() => this.#cattr.reopenTask(twin.id));
    } catch (error) {
      if (error.kind !== 'refused') throw error;
      return undefined;
    }
    return twin;
  }

  /** The closed tasks of the person that answer a question, as Cattr has them now. */
  closed(query) {
    return this.#insist(() => this.#cattr.closedTasks(query));
  }

  /** A task as Cattr has it now, with its description. */
  describe(id) {
    return this.#insist(() => this.#cattr.task(id));
  }

  /**
   * Closes a task and returns the status that it had, to open it again as it was. If it is running, it stops then,
   * and its time is recorded: without an answer from Cattr nothing changes, and the task goes on.
   */
  async close(task) {
    const status = await this.#insist(() => this.#cattr.closeTask(task.id));
    const { id, name, project, projectId } = task;
    const { running, used } = this.state();
    const runs = running.has(id);
    this.#keep(() => {
      this.#store.set(
        'tasks',
        this.tasks.filter((one) => one.id !== id),
      );
      // Used in the last day, it goes on among the recent ones.
      if (!(used.get(id) > this.#now() - DAY)) return;
      const others = this.others.filter((one) => one.id !== id);
      this.#store.set('others', [...others, { id, name, project, projectId }]);
    });
    if (runs) this.stop([id]);
    return status;
  }

  /** Opens a closed task again, with the status that it had or with the first open one of the panel. */
  async reopen(task, status) {
    await this.#insist(() => this.#cattr.reopenTask(task.id, status));
    this.#keep(() => this.#open(task));
  }

  /** Changes what is given of a task, open or not: `name`, `projectId` with its `project`, `description`. */
  async edit(task, change) {
    await this.#insist(() => this.#cattr.editTask(task.id, change));
    const { name = task.name, projectId = task.projectId, project = task.project } = change;
    const changed = (one) => (one.id === task.id ? { ...one, name, projectId, project } : one);
    this.#keep(() => {
      this.#store.set('tasks', this.tasks.map(changed));
      if (this.others.length) this.#store.set('others', this.others.map(changed));
    });
    return changed(task);
  }

  /**
   * Adds what the person did to the end of the description of a task, as Cattr has it at that moment. Returns what
   * takes it out. With `again`, the answer to a first try did not come, and the note may be there already.
   */
  async note(task, words, again = false) {
    const day = dayOf(this.#now());
    const change = (description) => this.#insist(() => this.#cattr.editTask(task.id, { description }));
    let added;
    await change((before) => {
      const noted = addNotes(before, words, day);
      added = noted.added;
      return again && hasNotes(before, added) ? before : noted.description;
    });
    return () => change((now) => removeNotes(now, added));
  }

  /**
   * The time that the person has between two moments, in any task, with its `name` and `project`. What is running goes
   * on, and has no end.
   */
  async taken(from, to) {
    await this.#deliverAll();
    const records = await this.#insist(() => this.#cattr.records(from, to));
    for (const [taskId, { startedAt }] of this.state().running) {
      if (startedAt <= to) records.push({ taskId, from: startedAt, to: Infinity });
    }
    const tasks = new Map([...this.others, ...this.tasks].map((task) => [task.id, task]));
    const missing = new Set(records.map(({ taskId }) => taskId).filter((id) => !tasks.has(id)));
    const found = missing.size ? await this.#insist(() => this.#cattr.tasksById([...missing])) : [];
    for (const task of found) tasks.set(task.id, task);
    return records.map((record) => {
      const { name = `#${record.taskId}`, project = '' } = tasks.get(record.taskId) ?? {};
      return { ...record, name, project };
    });
  }

  /**
   * Records time that nobody counted, as `{ from, to }` pieces: all of them or none. Returns what takes them out. What
   * the task has by then is not recorded twice.
   */
  async addTime(taskId, pieces) {
    await this.#deliverAll();
    const stored = [];
    // Another device may have started the task after the person chose the time. From there on, the run has it.
    const { startedAt = Infinity } = this.state().running.get(taskId) ?? {};
    const remove = async () => {
      for (const id of stored) await this.#cattr.remove(id);
    };
    const showNow = () => this.sync().then((synced) => synced && this.#readUses().catch(() => {}));
    try {
      for (const { from, to } of pieces) {
        for (const piece of splitByDay(from, Math.min(to, startedAt - GAP))) {
          await this.#insist(() => this.#record(taskId, piece, { byHand: true, stored }));
        }
      }
    } catch (error) {
      await remove().catch(() => {});
      throw error;
    } finally {
      showNow();
    }
    return async () => {
      await this.#insist(remove);
      showNow();
    };
  }

  /**
   * What the person did between two moments: the `records`, where what is running goes until now, which is `at`, and
   * the `tasks` that they are about, with their descriptions.
   */
  async worked(from, to) {
    // Without a click that is still on its way, the hours would be wrong.
    if (!(await this.sync()) || this.waiting) throw new CattrError('offline');
    const at = toSecond(this.#now());
    const { running } = this.state();
    const stored = await this.#insist(() => this.#cattr.records(from, to));
    // Another device may have stopped a task a moment ago.
    const going = [...running]
      .map(([taskId, { startedAt }]) => ({ taskId, startedAt }))
      .filter((run) => !isOver(run, stored));
    const records = [
      ...stored,
      ...going.map(({ taskId, startedAt }) => ({ taskId, from: startedAt, to: at })),
    ].filter((record) => record.from < to && record.to > from);
    const ids = [...new Set(records.map(({ taskId }) => taskId))];
    const tasks = ids.length ? await this.#insist(() => this.#cattr.describedTasks(ids)) : [];
    return { records, tasks, at };
  }

  /** Until the clicks reach Cattr, it does not have the time of a run that they ended, which would seem free. */
  async #deliverAll() {
    if (this.waiting) await this.sync();
    if (this.waiting) throw new CattrError('offline');
  }

  /** Puts a task in the list of the open ones. */
  #open({ id, name, project, projectId, locked }) {
    const others = this.others.filter((one) => one.id !== id);
    this.#store.set('others', others.length ? others : undefined);
    this.#store.set('tasks', [
      ...this.tasks.filter((one) => one.id !== id),
      { id, name, project, projectId, ...(locked && { locked }) },
    ]);
  }

  /** Changes the lists at once. A reading that was on its way may bring them as they were, so it changes them again. */
  #keep(change) {
    const again = () => {
      change();
      this.#changed();
    };
    again();
    this.#listing?.then(again);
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

  /** Sends the clicks and reads what is running. Calls during a turn share the next one. Returns whether it worked. */
  sync() {
    this.#next ??= this.#current.then(async () => {
      this.#next = undefined;
      this.#current = this.#attempt(() => this.#exchange());
      const worked = await this.#current;
      this.#changed();
      return worked;
    });
    return this.#next;
  }

  async #attempt(job) {
    try {
      await job();
      this.online = true;
      return true;
    } catch (error) {
      if (!error.kind) console.error(error);
      if (error.kind === 'denied') this.dispatchEvent(new Event('denied'));
      else this.online = false;
      return false;
    }
  }

  async #exchange() {
    const failure = this.waiting && (await this.#lock(() => this.#send()));
    const at = this.#now();
    const day = startOfDay(at);
    // What was delivered until now is in this reading. What another window delivers meanwhile waits for the next one.
    const delivered = this.#store.list('outbox').filter(([, { sent }]) => sent);
    const own = this.#store.list('own');
    const found = await this.#cattr.marks();
    const [marks, totals] = await Promise.all([
      this.#goingOn(found),
      this.#cattr.totals(day, startOfDay(day, 1) - SECOND),
    ]);
    // The second of each mark is not work.
    for (const { taskId, from } of found) if (from >= day) totals.set(taskId, totals.get(taskId) - 1);
    await this.#tellDeleted(found);
    // A reading that began later, in another window, knows of clicks that this one may have missed.
    const later = this.#reading.at > at && this.#reading.at <= this.#now();
    const seconds = [...totals].filter(([, time]) => time > 0);
    if (!later) this.#store.set('reading', { at, marks, totals: { day, seconds } });
    this.#use([
      ...marks.map(({ taskId }) => [taskId, at]),
      ...delivered.map(([, click]) => [click.taskId, click.at]),
    ]);

    // Only now, with their result known in every window, the clicks can go.
    for (const [key] of delivered) this.#store.set(key);
    for (const [key] of own) if (!marks.some(({ id }) => key === `own.${id}`)) this.#store.set(key);
    await this.#nameOthers();
    if (failure) throw failure;
  }

  /** The marks of what is running. */
  async #marks() {
    return this.#goingOn(await this.#cattr.marks());
  }

  /**
   * Leaves out the marks whose run already has its record. A stop stores it first, and the device may go to sleep
   * before it removes the mark: the others would count the time twice. The first one to notice removes it.
   */
  async #goingOn(marks) {
    if (!marks.length) return marks;
    const starts = marks.map(({ startedAt }) => startedAt);
    const records = await this.#cattr.records(Math.min(...starts), Math.max(...starts));
    const over = marks.filter((mark) => isOver(mark, records));
    for (const { id } of over) await this.#cattr.remove(id).catch(() => {});
    return marks.filter((mark) => !over.includes(mark));
  }

  /**
   * A run that was there in the last reading and left nothing behind: someone deleted its mark in the panel, where it
   * looks like a mistake. The time would go without a word.
   */
  async #tellDeleted(found) {
    const { at, marks } = this.#reading;
    const runs = (id) => found.some(({ taskId }) => taskId === id);
    for (const [key, { type, taskId }] of this.#store.list('notices')) {
      if (type === 'deleted' && runs(taskId)) this.#store.set(key); // It is running again.
    }
    const now = this.#now();
    if (!(now - at < DAY)) return;
    const clicks = this.#store.list('outbox').map(([, click]) => click);
    // A run that ends at once, after a click by mistake, leaves nothing either. It may end in any device.
    const isShort = (mark) =>
      (this.#clickOf(mark) ? now : at) - mark.startedAt < MINUTE ||
      clicks.some(
        ({ type, taskId, at: end }) =>
          (taskId === mark.taskId || (type === 'start' && this.simultaneous === false)) &&
          Math.abs(end - mark.startedAt) < MINUTE,
      );
    const isMeant = ({ taskId: id }) =>
      clicks.some(({ type, taskId, drop }) => taskId === id && (type === 'start' || drop));
    const gone = marks.filter((mark) => !runs(mark.taskId) && !isMeant(mark) && !isShort(mark));
    if (!gone.length) return;
    const records = await this.#cattr.records(Math.min(...gone.map(({ startedAt }) => startedAt)), now);
    for (const { taskId, startedAt } of gone) {
      const recorded = records.some((record) => record.taskId === taskId && record.to >= startedAt);
      if (!recorded) this.#tell({ type: 'deleted', taskId, at: startedAt });
    }
  }

  /** Finds out what the tasks used in the last day that are not in the list are called. */
  async #nameOthers() {
    await this.#listing;
    const open = new Set(this.tasks.map(({ id }) => id));
    const since = this.#now() - DAY;
    const recent = [...this.state().used].filter(([id, time]) => time > since && !open.has(id));
    const ids = recent.map(([id]) => id);
    const others = this.others.filter(({ id }) => ids.includes(id));
    const missing = ids.filter((id) => !others.some((task) => task.id === id));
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

  /**
   * Delivers the clicks in order. If Cattr fails with one of them again, the ones of the other tasks go on without it,
   * and the failure is returned. What happens to each click is stored right away: this window may close at any moment.
   */
  async #send() {
    let marks = await this.#marks();
    // Another window may have sent them while this one waited. What it wrote takes a moment to show up here.
    const clicks = this.#clicks;
    const stuck = new Set();
    let failure;
    for (const [index, [key, click]] of clicks.entries()) {
      if (stuck.has(click.taskId)) continue;
      this.#store.set(key, { ...click, tried: true });
      const next = clicks.slice(index + 1).map(([, other]) => other);
      try {
        marks = await this.#deliver({ ...click, until: endOf(click, next) }, marks);
        this.#store.set(key, { ...click, sent: true });
      } catch (error) {
        if (error.kind !== 'failed') throw error;
        this.#store.set(key, { ...click, tried: true, failed: true });
        if (!click.failed) throw error;
        failure = error;
        stuck.add(click.taskId);
        marks = await this.#marks();
      }
    }
    return failure;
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
        return this.#deliver(click, await this.#marks(), tries - 1);
      }
      this.#tellRefusal(click.type, click.taskId, error);
      return this.#marks();
    }
  }

  /** Cattr would refuse it again. The person has to know, and what comes after goes on. */
  #tellRefusal(click, taskId, error) {
    if (error.kind !== 'refused') throw error;
    const { code, reason } = error;
    this.#tell({ type: 'refused', click, taskId, code, reason });
  }

  /** Another try may end the same way, and once is enough for the person. */
  #tell(notice) {
    const same = ([, other]) => JSON.stringify(other) === JSON.stringify(notice);
    if (!this.#store.list('notices').some(same)) this.#store.add('notices', notice);
  }

  /** The person is trying again, and what happened the last time does not matter anymore. */
  #forgetNotices(taskId) {
    for (const [key, notice] of this.#store.list('notices')) {
      if (notice.type !== 'overlap' && notice.taskId === taskId) this.#store.set(key);
    }
  }

  async #start({ taskId, at, tried, until }, before) {
    let marks = before;
    // It may be running already: another device started it, or the answer to a first try got lost.
    let found = doneBy(marks, { taskId, at });
    if (!found && tried && (await this.#hasRecord(taskId, at))) {
      // The record may be the mark itself, if Cattr has just done the first try. If not, the run came and went.
      marks = await this.#marks();
      found = doneBy(marks, { taskId, at });
      if (!found) return marks;
    }
    const mark = found ?? (await this.#mark(taskId, at));
    if (mark.startedAt >= at) this.#store.set(`own.${mark.id}`, { at });
    const together = marks.some((other) => other.taskId !== taskId);
    if (together || this.simultaneous === undefined) await this.#askAboutOverlap(mark);
    if (this.simultaneous === false && (together || !found)) return this.#leaveOne(mark, until);
    return found ? marks : [...marks, mark];
  }

  /** Whether a start reached Cattr in a first try. Another device may have stopped the task since then. */
  async #hasRecord(taskId, at) {
    const records = await this.#cattr.records(at, at + TOLERANCE);
    return records.some((record) => record.taskId === taskId && record.from >= at && !record.byHand);
  }

  /**
   * Right after a stop, the record of the task is where the mark would be. A few seconds later it fits. What is there
   * may also be a first try, if Cattr took long to do it.
   */
  async #mark(taskId, at) {
    for (let startedAt = at; ; startedAt += GAP) {
      try {
        return await this.#cattr.mark(taskId, startedAt);
      } catch (error) {
        if (!error.overlaps || startedAt - at >= TOLERANCE) throw error;
        const late = doneBy(await this.#marks(), { taskId, at });
        if (late) return late;
      }
    }
  }

  /** When the person clicked, if it was in this browser. */
  #clickOf({ id }) {
    return this.#store.get(`own.${id}`)?.at;
  }

  /** For a click the last answer is good for a while: it only changes if someone changes the server. */
  async #askAboutOverlap(mark) {
    if (mark && this.#now() - this.#asked < 10 * MINUTE) return;
    const taken = mark ?? this.#reading.marks[0] ?? (await this.#cattr.lastRecord());
    if (!taken) return;
    this.#store.set('simultaneous', await this.#cattr.acceptsOverlap(taken));
    this.#asked = this.#now();
  }

  /**
   * On a server that accepts one task at a time, the last one to start goes on, and each of the others ends where the
   * next one begins. The clicks give the order, because a mark may have moved to find room. `mine` is the mark of the
   * click that is being delivered, which the next clicks of this browser may end sooner, at `until`.
   */
  async #leaveOne(mine, until) {
    const marks = await this.#marks(); // With what another device may have started at the same moment.
    const order = (mark) => this.#clickOf(mark) ?? mark.startedAt;
    marks.sort((a, b) => order(a) - order(b) || (a.id === mine.id) - (b.id === mine.id));
    const left = marks.filter(({ taskId }) => taskId === marks.at(-1).taskId);
    for (const mark of marks.filter((one) => !left.includes(one))) {
      const next = marks.slice(marks.indexOf(mark) + 1).filter(({ taskId }) => taskId !== mark.taskId);
      const end = Math.min(...next.map(({ startedAt }) => startedAt - GAP));
      try {
        await this.#end(mark, mark.id === mine.id ? Math.min(end, until) : end);
      } catch (error) {
        this.#tellRefusal('stop', mark.taskId, error);
        left.push(mark);
      }
    }
    return left;
  }

  async #stop(click, marks) {
    const runs = marks.filter(({ taskId }) => taskId === click.taskId);
    // After a change of time zone in the panel, Cattr answers with the wrong times until its next restart.
    const moved = runs.some((mark) => Math.abs(mark.startedAt - this.#clickOf(mark)) > TOLERANCE);
    if (moved) throw new CattrError('refused', { code: 'time-zone' });
    const ended = runs.filter((mark) => covers(click, mark)).sort((a, b) => a.startedAt - b.startedAt);
    if (!ended.length) return marks;
    const [first, ...repeated] = ended;
    for (const mark of repeated) await this.#cattr.remove(mark.id);
    await this.#end(first, click.drop ? first.startedAt : click.at);
    return marks.filter((mark) => !ended.includes(mark));
  }

  /**
   * Changes a mark for the records of its time, which is none if the end is not after the start. The one that begins
   * with the run is the last to go: it tells the other devices that nothing is missing.
   */
  async #end({ id, taskId, startedAt }, at) {
    for (const piece of splitByDay(startedAt, at)) await this.#record(taskId, piece);
    await this.#cattr.remove(id);
  }

  /** The ids of the new records go to `stored`. */
  async #record(taskId, piece, { byHand, stored = [] } = {}) {
    const store = async ({ from, to }) => {
      const record = await this.#cattr.record(taskId, from, to, byHand);
      stored.push(record.id);
      return record;
    };
    let mine;
    try {
      mine = await store(piece);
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
      stored.pop();
    }
    const others = records.filter((record) => record.taskId !== taskId);
    for (const free of subtract(piece, same)) {
      try {
        await store(free);
      } catch (error) {
        if (!error.overlaps || !others.length) throw error;
        // This server accepts one task at a time, and another one has part of this time. The person has to know.
        for (const rest of subtract(free, others)) await store(rest);
        for (const { from, to } of others) {
          const lost = { from: Math.max(from, free.from), to: Math.min(to, free.to) };
          // Changing from one task to the other takes this long on such a server.
          if (lost.to - lost.from > GAP) this.#tell({ type: 'overlap', taskId, ...lost });
        }
      }
    }
  }
}
