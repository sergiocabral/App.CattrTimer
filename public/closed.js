import { longest, plain } from './words.js';

const PAGE = 50;
/** How long the typing has to rest before Cattr is asked. */
const REST = 300;

/**
 * The closed tasks of the person that answer a question, as Cattr gives them: a page at a time, the last one to change
 * first. `change` shows the screen again when something comes.
 */
export function closedTasks({ tracker, change }) {
  let asked;
  let tasks = [];
  let more = false;
  /** `loading` until the first page comes, `failed` if it does not, and `ready` with it. */
  let state = 'idle';
  let reading = false;
  let turn = 0;
  let timer;

  async function read(limit, offset = 0) {
    const mine = ++turn;
    const { piece: words, projectIds } = asked;
    reading = true;
    try {
      const found = await tracker.closed({ words, projectIds, limit, offset });
      if (mine !== turn) return;
      const known = new Set(offset ? tasks.map(({ id }) => id) : []);
      tasks = [...(offset ? tasks : []), ...found.tasks.filter(({ id }) => !known.has(id))];
      more = found.more;
      state = 'ready';
    } catch {
      // Who asked for it sees that it did not come. What was on the screen stays.
      if (mine === turn && state !== 'ready') state = 'failed';
    } finally {
      if (mine === turn) {
        reading = false;
        change();
      }
    }
  }

  /** Asks Cattr only when the question changes: `words` and `projectIds`. While the person types, it waits a rest. */
  function ask({ words = '', projectIds } = {}) {
    const piece = plain(longest(words));
    if (asked && String(asked.projectIds) === String(projectIds)) {
      if (asked.piece === piece) return;
      // Everything with the shorter piece came, and what has the longer one is among it.
      if (state === 'ready' && !more && !reading && piece.includes(asked.piece)) return;
    }
    const typing = Boolean(asked && piece);
    asked = { piece, projectIds };
    tasks = [];
    more = false;
    state = 'loading';
    turn++;
    clearTimeout(timer);
    timer = setTimeout(() => read(PAGE), typing ? REST : 0);
  }

  return {
    ask,
    /** Reads the same question again, as many tasks as there are on the screen. */
    again() {
      if (!asked) return;
      clearTimeout(timer);
      read(Math.max(PAGE, tasks.length));
    },
    next() {
      if (state === 'ready' && more && !reading) read(PAGE, tasks.length);
    },
    /** A task that opened again. */
    forget(id) {
      tasks = tasks.filter((task) => task.id !== id);
    },
    /** A task that was just closed is the first one. */
    add(task) {
      if (state !== 'ready' || asked.projectIds?.includes(task.projectId) === false) return;
      tasks = [{ ...task, closed: true }, ...tasks.filter(({ id }) => id !== task.id)];
    },
    get tasks() {
      return tasks;
    },
    get more() {
      return more;
    },
    get state() {
      return state;
    },
    get reading() {
      return reading;
    },
  };
}
