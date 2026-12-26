import { presenceAlert } from './alert.js';
import { Beeper } from './beeper.js';
import { Cattr } from './cattr.js';
import { ComputerUse } from './computer.js';
import { $, browser, hasMouse, text, when, write } from './dom.js';
import { taskList } from './list.js';
import { newTaskForm } from './new-task.js';
import { showNotices } from './notices.js';
import { Presence } from './presence.js';
import { settingsPage } from './settings.js';
import { MINUTE, SECOND, clock } from './time.js';
import { Tracker } from './tracker.js';

const PACE = 10 * SECOND;
const HIDDEN_PACE = MINUTE;
const TASKS_PACE = 5 * MINUTE;
/** How long the button that undoes "Stop all" stays. */
const REGRET = 20 * SECOND;
/** How long the sign-out waits for Cattr. Forgetting the access in this browser is what matters more. */
const FAREWELL = 3 * SECOND;
const SMALL_WINDOW = 'cattr-timer';
const SEVERAL = 'https://github.com/sergiocabral/App.CattrTimer#several-tasks-at-the-same-time';

/** The screen with the tasks. `leave` goes back to the sign-in with a message, and `reopen` starts the page again. */
export async function openTimer({ session, store, version, leave, reopen }) {
  const cattr = new Cattr(session);
  const name = `cattr-timer:${session.server}|${session.user.id}`;
  const lock = navigator.locks && ((job) => navigator.locks.request(name, job));
  const tracker = new Tracker({ cattr, store, lock });
  const beeper = new Beeper();
  const presence = new Presence({
    store,
    beeper,
    // A phone suspends the page when the screen goes off: no beep would play.
    tasks: () => (hasMouse() ? ownTasks() : []),
    stop: (taskIds, at) => tracker.stop(taskIds, at),
  });
  const computer = new ComputerUse((since) => presence.left(since));
  const small = window.name === SMALL_WINDOW || matchMedia('(display-mode: standalone)').matches;
  let ready = false;
  let synced = Date.now();
  let loaded = synced;
  let stopped;
  let badge = 0;

  const ownTasks = () => [...tracker.state().running].filter(([, { own }]) => own).map(([id]) => id);

  const showAlert = presenceAlert({
    presence,
    start: (taskId) => tracker.start(taskId),
    change: () => show(),
  });
  const list = taskList({
    tracker,
    store,
    memory: small ? 'small-tab' : 'tab',
    change: () => show(),
    create: (words) => newTask.open(words),
  });
  const newTask = newTaskForm({
    tracker,
    store,
    done(id, start) {
      if (start) tracker.start(id);
      list.reveal(id);
    },
  });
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
    $('#stop-all').disabled = !running.size;
  }

  function showCount(count, left) {
    document.title = left ? `${left} · ${text.areYouThere}` : `${count ? `(${count}) ` : ''}Cattr Timer`;
    // The number over the icon of the installed app.
    if (count !== badge) navigator.setAppBadge?.((badge = count)).catch(() => {});
  }

  const nameOf = (id) =>
    `“${[...tracker.tasks, ...tracker.others].find((task) => task.id === id)?.name ?? `#${id}`}”`;

  function explain(notice) {
    if (notice.type === 'overlap')
      return text.overlap(nameOf(notice.taskId), when(notice.from), when(notice.to));
    const reason = notice.code === 'time-zone' ? text.timeZone : notice.reason;
    return (notice.click === 'start' ? text.refusedStart : text.refusedStop)(nameOf(notice.taskId), reason);
  }

  function notices({ running }) {
    const problems = store.list('notices').map(([key, notice]) => ({
      key,
      message: explain(notice),
      actions: [[text.dismiss, () => store.set(key)]],
      problem: true,
    }));
    const tips = [];
    const remember = (key) => () => store.set(key, true);
    if (stopped && !running.size && Date.now() < stopped.until) {
      const actions = [[text.startAgain, startAgain]];
      tips.push({ message: text.stoppedAll(stopped.tasks.length), actions });
    }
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
      if (computer.state === 'prompt') {
        const actions = [
          [text.computerAllow, () => computer.ask()],
          [text.notNow, remember('knows-check')],
        ];
        tips.push({ message: text.computerOffer, actions });
      } else if (!computer.state) {
        const actions = [
          [text.gotIt, remember('knows-check')],
          [text.change, () => settings.open()],
        ];
        tips.push({ message: text.presenceIntro(presence.settings.minutes), actions });
      }
    }
    // One tip at a time, because the tasks are what matters here.
    return [...problems, ...tips.slice(0, 1)];
  }

  function show() {
    const state = tracker.state();
    showCount(state.running.size, showAlert());
    if (document.hidden) return;
    list.show(state, Boolean(store.get('tasks')));
    showFooter(state);
    showNotices(notices(state), show);
  }

  async function load() {
    synced = loaded = Date.now();
    $('#refresh-all').classList.add('busy');
    await tracker.load();
    $('#refresh-all').classList.remove('busy');
  }

  function sync() {
    synced = Date.now();
    return tracker.sync();
  }

  function stopAll() {
    const tasks = [...tracker.state().running.keys()];
    stopped = { tasks, until: Date.now() + REGRET };
    tracker.stop(tasks);
  }

  function startAgain() {
    for (const taskId of stopped.tasks) tracker.start(taskId);
    stopped = undefined;
  }

  async function signOut() {
    const { waiting } = tracker;
    await Promise.race([cattr.signOut().catch(() => {}), new Promise((done) => setTimeout(done, FAREWELL))]);
    tracker.forget();
    leave(waiting ? text.waiting(waiting) : '');
  }

  tracker.addEventListener('change', show);
  tracker.addEventListener('denied', () => {
    const { waiting } = tracker;
    leave([text.expired, waiting ? text.waiting(waiting) : ''].join(' ').trim());
  });

  $('#stop-all').onclick = stopAll;
  $('#refresh-all').onclick = load;
  $('#open-new').onclick = () => newTask.open($('#search').value.trim());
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

  $('#timer').hidden = false;
  show();
  await load();
  ready = true;
  await computer.start(show);

  // From here on, with what is running known, the signs count. A long absence ends in a question.
  presence.sign();
  let pointer;
  addEventListener('pointermove', ({ clientX: x, clientY: y }) => {
    // With the mouse still, the browser also sends this event when something changes under it.
    const moved = pointer && (pointer.x !== x || pointer.y !== y);
    pointer = { x, y };
    if (moved) sign();
  });
  for (const event of ['pointerdown', 'keydown', 'wheel']) addEventListener(event, sign, { passive: true });

  function sign() {
    const alarm = presence.countdown;
    presence.sign();
    if (alarm) show();
  }

  new Worker('clock.js').onmessage = () => {
    if (computer.active) presence.sign();
    presence.tick();
    const now = Date.now();
    if (!document.hidden && now - loaded >= (store.get('tasks') ? TASKS_PACE : PACE)) load();
    else if (now - synced >= (document.hidden ? HIDDEN_PACE : PACE)) sync();
    show();
  };
  addEventListener('storage', ({ key }) => {
    // The windows of this browser share what each one reads, and only one of them asks Cattr at a time.
    if (key?.endsWith(':reading')) synced = Date.now();
    presence.tick();
    show();
  });
  addEventListener('online', sync);
  addEventListener('focus', sync);
  document.addEventListener('visibilitychange', () => document.hidden || (show(), sync()));
  // With the app closed, a click that is still on its way would only go the next time it opens in this browser.
  onbeforeunload = (event) => {
    if (tracker.waiting) event.preventDefault();
  };
  addEventListener('pagehide', () => presence.leave());
  show();
}
