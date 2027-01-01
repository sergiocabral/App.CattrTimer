import { addTimeForm } from './add-time.js';
import { presenceAlert } from './alert.js';
import { Beeper } from './beeper.js';
import { Cattr } from './cattr.js';
import { closedTasks } from './closed.js';
import { ComputerUse } from './computer.js';
import { $, browser, hasMouse, label, named, refusal, text, when, write } from './dom.js';
import { projectFilter } from './filter.js';
import { taskList } from './list.js';
import { windowLock } from './lock.js';
import { newTaskForm } from './new-task.js';
import { noteForm } from './note.js';
import { showNotices } from './notices.js';
import { Presence } from './presence.js';
import { reportPage } from './report-page.js';
import { settingsPage } from './settings.js';
import { taskManager } from './tasks.js';
import { MINUTE, SECOND, clock } from './time.js';
import { Tracker } from './tracker.js';

const PACE = 10 * SECOND;
const HIDDEN_PACE = MINUTE;
const TASKS_PACE = 5 * MINUTE;
/** How long a message about what was done stays, with the button that undoes it. */
const REGRET = 20 * SECOND;
/** How long the sign-out waits for Cattr. Forgetting the access in this browser is what matters more. */
const FAREWELL = 3 * SECOND;
const SMALL_WINDOW = 'cattr-timer';
const SEVERAL = 'https://github.com/sergiocabral/App.CattrTimer#several-tasks-at-the-same-time';

/**
 * The screen with the tasks. `leave` forgets the access and goes back to the sign-in, with a message and after what it
 * has to wait for. `reopen` starts the page again.
 */
export async function openTimer({ session, store, version, leave, reopen }) {
  const cattr = new Cattr(session);
  const lock = windowLock(`cattr-timer:${session.server}|${session.user.id}`, store);
  const tracker = new Tracker({ cattr, store, lock });
  const beeper = new Beeper();
  const presence = new Presence({
    store,
    beeper,
    // A phone suspends the page when the screen goes off: no beep would play.
    tasks: () => (hasMouse() ? watched() : []),
    stop: (taskIds, at) => tracker.stop(taskIds, at),
  });
  const computer = new ComputerUse((since) => presence.left(since));
  const small = window.name === SMALL_WINDOW || matchMedia('(display-mode: standalone)').matches;
  let ready = false;
  let leaving = false;
  let synced = Date.now();
  let loaded = synced;
  let loading;
  let stopped;
  let badge = 0;
  /** The view on the screen: the `timer`, the `tasks` or the `report`. */
  let view = 'timer';
  /** A message that goes away by itself. */
  let said;
  let told = 0;
  /** The tasks with a change on its way to Cattr. */
  const busy = new Set();

  /** The tasks that this browser started, without the ones that Cattr refused to stop: there is a message for them. */
  function watched() {
    const refused = store.list('notices').filter(([, { click }]) => click === 'stop');
    return [...tracker.state().running]
      .filter(([id, { own }]) => own && !refused.some(([, { taskId }]) => taskId === id))
      .map(([id, { startedAt }]) => ({ id, startedAt }));
  }

  const showAlert = presenceAlert({
    presence,
    start: (taskId, from) => tracker.start(taskId, from),
    change: () => show(),
  });
  const closed = closedTasks({ tracker, change: () => show() });
  const filter = projectFilter({
    tracker,
    store,
    closed,
    change() {
      views[view].rearrange();
      $('#view').scrollTop = 0;
    },
  });
  const list = taskList({
    tracker,
    store,
    filter,
    memory: small ? 'small-tab' : 'tab',
    on: () => view === 'timer',
    change: () => show(),
    create: (words) => newTask.open(words),
    note: (task) => (task.locked ? tell(text.mayNotChange, [], true) : note.open(task)),
    addTime: (task) => addTime.open(task),
    closed,
    busy,
    reopen: (task) => reopenTask(task).then((opened) => opened && view === 'timer' && list.reveal(task.id)),
    manage() {
      manager.seeClosed();
      setView('tasks');
    },
  });
  const manager = taskManager({
    tracker,
    filter,
    closed,
    busy,
    on: () => view === 'tasks',
    change: () => show(),
    create: (words) => newTask.open(words),
    edit: (task) => newTask.edit(task),
    close: closeTask,
    reopen: reopenTask,
    refuse: () => tell(text.mayNotChange, [], true),
    leave: goBack,
  });
  const report = reportPage({
    tracker,
    filter,
    store,
    person: session.user.name,
    on: () => view === 'report',
    change: () => show(),
    leave: goBack,
  });
  const views = { timer: list, tasks: manager, report };
  const newTask = newTaskForm({
    tracker,
    store,
    filter,
    done(id, start, reused) {
      if (reused) {
        closed.forget(id);
        tell(text.reused(nameOf(id)));
      }
      if (start) tracker.start(id);
      // Who only creates goes on looking after the tasks.
      if (start || view === 'timer') startNow(id, false);
      else show();
    },
    changed(task) {
      if (task.closed) closed.add(task);
      show();
    },
  });
  const note = noteForm({
    tracker,
    done: (task, undo) => tellDone(text.noted(named(task)), task, undo),
  });
  const addTime = addTimeForm({ tracker, done: (task, message, undo) => tellDone(message, task, undo) });
  const settings = settingsPage({
    session,
    version,
    tracker,
    presence,
    beeper,
    computer,
    change: () => show(),
    reopen,
    leave: signOut,
  });

  function showFooter({ running, total }) {
    const { online, waiting } = tracker;
    write($('#total'), clock(total));
    write($('#count'), text.running(running.size));
    write(
      $('#status'),
      online ? '' : [text.offline, waiting && text.clicks(waiting)].filter(Boolean).join(', '),
    );
    $('#stop-all').ariaDisabled = String(!running.size); // And not disabled, which would take the focus away.
  }

  /** The line over the bottom bar: how long the person has until the check stops the tasks. */
  function showWait() {
    const wait = ready ? presence.wait : undefined;
    const line = $('#wait');
    const beeps = String(wait?.beeps ?? 0);
    const root = document.documentElement;
    if (root.dataset.beeps !== beeps) root.dataset.beeps = beeps;
    line.hidden = !wait;
    if (wait) line.firstElementChild.style.transform = `scaleX(${wait.left.toFixed(4)})`;
  }

  function showCount(count, news) {
    document.title = news || `${count ? `(${count}) ` : ''}Cattr Timer`;
    // The number over the icon of the installed app.
    if (count !== badge) navigator.setAppBadge?.((badge = count)).catch(() => {});
  }

  const nameOf = (id) =>
    named([...tracker.tasks, ...tracker.others].find((task) => task.id === id) ?? { name: `#${id}` });

  function tell(message, actions = [], problem = false) {
    const forget = (action) => () => ((said = undefined), action());
    said = {
      until: Date.now() + REGRET,
      notice: {
        // The same words may be about another thing, which is the one that the button undoes.
        key: (told += 1),
        message,
        actions: actions.map(([caption, action]) => [caption, forget(action)]),
        problem,
      },
    };
    show();
  }

  const why = (task, error) =>
    error.kind === 'refused' ? text.notChanged(named(task), refusal(error)) : text.noAnswerFor(named(task));

  /** Tells what was done to a task, with the button that undoes it, which comes back if Cattr does not answer. */
  function tellDone(message, task, undo) {
    const actions = [[text.undo, back]];
    async function back() {
      const job = () => undo().then(() => (said = undefined));
      await act({ ...task, locked: false }, job, actions);
    }
    tell(message, actions);
  }

  /** One change of a task at a time. Returns whether Cattr took it. The `actions` go with the message if it did not. */
  async function act(task, job, actions = []) {
    if (busy.has(task.id)) return false;
    if (task.locked) return (tell(text.mayNotChange, [], true), false);
    busy.add(task.id);
    show();
    try {
      await job();
      return true;
    } catch (error) {
      if (error.kind !== 'denied') tell(why(task, error), actions, true);
      return false;
    } finally {
      busy.delete(task.id);
      show();
    }
  }

  function closeTask(task) {
    return act(task, async () => {
      const status = await tracker.close(task);
      closed.add(task);
      tell(text.closedNotice(named(task)), [[text.undo, () => reopenTask(task, status, true)]]);
    });
  }

  function reopenTask(task, status, undo) {
    return act(task, async () => {
      await tracker.reopen(task, status);
      closed.forget(task.id);
      if (undo) said = undefined;
      else tell(text.reopenedNotice(named(task)), [[text.startIt, () => startNow(task.id)]]);
    });
  }

  /** Goes to the timer and shows a task there, running if asked. */
  function startNow(id, start = true) {
    if (start) tracker.start(id);
    setView('timer');
    list.reveal(id);
  }

  function setView(next) {
    view = next;
    $('#timer').dataset.view = view;
    for (const button of $('#views').children) button.ariaCurrent = String(button.value === view);
    $('#view').scrollTop = 0;
    scrollTo(0, 0); // The report is the only one that scrolls the whole page.
    if (view === 'timer') list.rearrange();
    else views[view].enter();
    show();
  }

  /** In a tiny window only the button of the next view is there. */
  function focusSwitch() {
    const places = [...$('#views').children].filter((button) => button.offsetParent);
    (places.find((button) => button.value === view) ?? places[0]).focus();
  }

  function goBack() {
    setView('timer');
    focusSwitch();
  }

  function explain({ type, click, taskId, at, from, to, code, reason }) {
    if (type === 'overlap') return text.overlap(nameOf(taskId), when(from), when(to));
    if (type === 'deleted') return text.deleted(nameOf(taskId), when(at, 'short'));
    const why = { 'time-zone': text.timeZone, 'authorization.forbidden': text.forbidden }[code] ?? reason;
    return (click === 'start' ? text.refusedStart : text.refusedStop)(nameOf(taskId), why);
  }

  function notices({ running }) {
    const problems = store.list('notices').map(([key, notice]) => {
      const { type, click, taskId, at } = notice;
      const actions = [[text.dismiss, () => store.set(key)]];
      if (click === 'stop' && running.has(taskId)) actions.push([text.drop, () => tracker.drop(taskId)]);
      if (type === 'deleted') {
        actions.unshift([text.countSince(when(at, 'short')), () => tracker.start(taskId, at)]);
      }
      return { key, message: explain(notice), actions, problem: true };
    });
    if (running.size) stopped = undefined; // The person went on to something else.
    if (said && Date.now() >= said.until) said = undefined;
    const passing = said ? [said.notice] : [];
    if (stopped && Date.now() < stopped.until) {
      const actions = [[text.startAgain, startAgain]];
      return [...problems, { message: text.stoppedAll(stopped.tasks.length), actions }, ...passing];
    }
    if (said) return [...problems, ...passing];
    const tips = [];
    const remember = (key) => () => store.set(key, true);
    if (tracker.simultaneous === false && !store.get('knows-one')) {
      const actions = [
        [text.gotIt, remember('knows-one')],
        [text.runSeveral, () => window.open(SEVERAL, '_blank', 'noreferrer')],
      ];
      tips.push({ message: text.oneAtATime, actions });
    }
    const watching =
      ready && presence.settings.on && hasMouse() && [...running.values()].some(({ own }) => own);
    if (watching && beeper.mute && !store.get('knows-mute')) {
      tips.push({ message: text.noSound, actions: [[text.gotIt, remember('knows-mute')]] });
    } else if (watching && !beeper.unlocked && !beeper.mute) {
      tips.push({ message: text.soundLocked, actions: [] });
    }
    // In a tiny window there is no room to explain, and the settings say it too.
    if (watching && innerHeight >= 420 && !store.get('knows-check')) {
      const intro = text.presenceIntro(presence.settings.minutes);
      if (computer.state === 'prompt') {
        const actions = [
          [text.computerAllow, () => computer.ask()],
          [text.dismiss, remember('knows-check')],
        ];
        tips.push({ message: `${intro} ${text.computerOffer}`, actions });
      } else if (computer.state !== 'granted') {
        const actions = [
          [text.gotIt, remember('knows-check')],
          [text.change, () => settings.open()],
        ];
        tips.push({ message: `${intro} ${text.presenceMouse}`, actions });
      }
    }
    // One tip at a time, and only without problems, because the tasks are what matters here.
    return problems.length ? problems : tips.slice(0, 1);
  }

  function show() {
    const state = tracker.state();
    showCount(state.running.size, showAlert(state.running));
    if (document.hidden) return;
    views[view].show(state, Boolean(store.get('tasks')));
    filter.show();
    showFooter(state);
    showWait();
    showNotices(notices(state), show);
  }

  function load() {
    synced = loaded = Date.now();
    if (view === 'tasks') closed.again();
    if (view === 'report') report.again();
    $('#refresh-all').classList.add('busy');
    loading ??= tracker.load().finally(() => {
      loading = undefined;
      $('#refresh-all').classList.remove('busy');
    });
    return loading;
  }

  function sync() {
    synced = Date.now();
    return tracker.sync();
  }

  function stopAll() {
    const tasks = [...tracker.state().running.keys()];
    if (!tasks.length) return;
    stopped = { tasks, until: Date.now() + REGRET };
    tracker.stop(tasks);
  }

  function startAgain() {
    for (const taskId of stopped.tasks) tracker.start(taskId);
    stopped = undefined;
  }

  /** The access leaves this browser right away, even if the person closes the window now. Then Cattr hears of it. */
  function signOut() {
    leaving = true;
    const { waiting } = tracker;
    const { size } = tracker.state().running;
    const heard = cattr.signOut().catch(() => {});
    const tired = new Promise((done) => setTimeout(done, FAREWELL));
    const words = [size ? text.leftRunning(size) : '', waiting ? text.waiting(waiting) : ''];
    leave(words.join(' ').trim(), Promise.race([heard, tired]));
  }

  tracker.addEventListener('change', show);
  tracker.addEventListener('denied', () => {
    if (leaving) return;
    leaving = true;
    const { waiting } = tracker;
    leave([text.expired, waiting ? text.waiting(waiting) : ''].join(' ').trim());
  });

  $('#sum').title = text.sum;
  $('#stop-all').onclick = stopAll;
  $('#refresh-all').onclick = load;
  $('#views').onclick = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    setView(button.value);
    focusSwitch();
  };
  setView('timer');
  $('#open-settings').onclick = () => settings.open();
  $('#open-window').hidden = small || !hasMouse();
  $('#open-window').onclick = () => {
    const place = Object.entries({ width: 440, height: 600, ...browser.get('window') });
    window.open('./', SMALL_WINDOW, `popup,${place.map((pair) => pair.join('=')).join()}`);
  };
  if (window.name === SMALL_WINDOW) {
    // It opens again where the person left it.
    addEventListener('pagehide', () =>
      browser.set('window', { left: screenX, top: screenY, width: innerWidth, height: innerHeight }),
    );
  }

  // The browser only lets a page make sounds after a click or a key.
  beeper.unlock();
  for (const event of ['click', 'keydown']) addEventListener(event, () => beeper.unlock().then(show));

  let pointer;
  addEventListener('pointermove', ({ clientX: x, clientY: y }) => {
    // With the mouse still, the browser also sends this event when something changes under it.
    const moved = pointer && (pointer.x !== x || pointer.y !== y);
    pointer = { x, y };
    if (moved) sign();
  });
  for (const event of ['pointerdown', 'keydown', 'wheel']) addEventListener(event, sign, { passive: true });

  // Held down, the key Enter would click again and again: a task would start and stop many times.
  const once = (event) => event.repeat && event.key === 'Enter' && event.preventDefault();
  addEventListener('keydown', once, { capture: true });

  function sign() {
    if (!ready) return;
    const alarm = presence.countdown;
    presence.sign();
    if (alarm) show();
  }

  /** The clock of the computer may also go back. */
  const due = (last, pace) => Math.abs(Date.now() - last) >= pace;

  function tick() {
    if (ready && computer.active) presence.sign();
    if (ready) presence.tick();
    if (!document.hidden && due(loaded, store.get('tasks') ? TASKS_PACE : PACE)) load();
    else if (due(synced, document.hidden ? HIDDEN_PACE : PACE)) sync();
    show();
  }
  const rhythm = new Worker('clock.js');
  rhythm.onmessage = tick;
  rhythm.onerror = () => setInterval(tick, SECOND); // It did not come, and the page keeps the rhythm as it can.
  addEventListener('storage', ({ key, newValue }) => {
    // The windows of this browser share what each one reads, and only one of them asks Cattr at a time.
    if (newValue && key.endsWith(':reading')) {
      synced = Date.now();
      tracker.online = true;
    }
    if (ready) presence.tick();
    show();
  });
  // Who comes back may have created a task in the panel.
  const back = () => (due(loaded, PACE) ? load() : sync());
  addEventListener('online', sync);
  addEventListener('focus', back);
  document.addEventListener('visibilitychange', () => document.hidden || (show(), back()));
  // With the app closed, a click that is still on its way would only go the next time it opens in this browser.
  onbeforeunload = (event) => {
    if (tracker.waiting) event.preventDefault();
  };
  addEventListener('pagehide', () => presence.leave());

  $('#timer').hidden = false;
  show();
  computer.start(show).catch(() => {}); // Without it, there are still the signs in the window.
  await load();
  // From here on, with what is running known, the signs count. A long absence ends in a question.
  ready = true;
  presence.sign();
  show();
}
