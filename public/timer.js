import { Beeper } from './beeper.js';
import { Cattr } from './cattr.js';
import { ComputerUse } from './computer.js';
import { $, button, label, language, text, write } from './dom.js';
import { Presence } from './presence.js';
import { MINUTE, SECOND, clock, startOfDay } from './time.js';
import { Tracker } from './tracker.js';

const PACE = 10 * SECOND;
const HIDDEN_PACE = MINUTE;
const TASKS_PACE = 5 * MINUTE;
const SMALL_WINDOW = 'cattr-timer';

/** The screen with the tasks. `leave` goes back to the sign-in with a message. */
export async function openTimer({ session, store, version, leave }) {
  const cattr = new Cattr(session);
  const name = `cattr-timer:${session.server}|${session.user.id}`;
  const lock = navigator.locks && ((job) => navigator.locks.request(name, job));
  const tracker = new Tracker({ cattr, store, lock });
  const beeper = new Beeper();
  const presence = new Presence({
    store,
    beeper,
    // Without a mouse it is a phone, which suspends the page when the screen goes off: no beep would play.
    tasks: () => (hasMouse() ? ownTasks() : []),
    stop: (taskIds, at) => tracker.stop(taskIds, at),
  });
  const computer = new ComputerUse((since) => presence.left(since));
  let permission = await computer.permission();
  let ready = false;
  let synced = Date.now();
  let loaded = synced;

  const hasMouse = () => matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;
  const ownTasks = () => [...tracker.state().running].filter(([, { own }]) => own).map(([id]) => id);

  // Tasks

  const rows = new Map();
  const plain = (words) => words.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }).compare;

  function row(id) {
    if (!rows.has(id)) {
      const element = $('#task').content.firstElementChild.cloneNode(true);
      element.dataset.id = id;
      rows.set(id, element);
    }
    return rows.get(id);
  }

  /** Running tasks that left the list, closed in the panel for example, come first. Then the starred ones. */
  function listed(running) {
    const stars = store.get('stars') ?? [];
    const tasks = new Map(tracker.tasks.map((task) => [task.id, { ...task, rank: stars.indexOf(task.id) }]));
    for (const task of tasks.values()) if (task.rank < 0) task.rank = stars.length;
    for (const [id, { name, project }] of running) {
      if (!tasks.has(id)) tasks.set(id, { id, name: name || `#${id}`, project: project ?? '', rank: -1 });
    }
    const words = plain($('#search').value).split(/\s+/);
    return [...tasks.values()]
      .filter((task) => words.every((word) => plain(`${task.name} ${task.project}`).includes(word)))
      .sort((a, b) => a.rank - b.rank || compare(a.name, b.name) || compare(a.project, b.project));
  }

  function showTasks({ running, seconds }) {
    const list = $('#tasks');
    const tasks = listed(running);
    const stars = store.get('stars') ?? [];
    for (const task of tasks) {
      const element = row(task.id);
      const [star, time] = element.querySelectorAll('button');
      const isRunning = running.has(task.id);
      write($('.name', element), task.name);
      write($('.project', element), task.project);
      write(time, clock(seconds.get(task.id) ?? 0));
      label(time, isRunning ? text.stop(task.name) : text.start(task.name));
      label(star, text.star(task.name));
      time.ariaPressed = String(isRunning);
      star.ariaPressed = String(stars.includes(task.id));
    }
    const wanted = tasks.map(({ id }) => row(id));
    const same =
      wanted.length === list.children.length && wanted.every((item, i) => item === list.children[i]);
    if (!same) list.replaceChildren(...wanted);
    list.hidden = !tasks.length;
    $('#empty').hidden = tasks.length > 0 || !ready;
    write($('#empty'), $('#search').value ? text.notFound : text.noTasks);
  }

  function showFooter({ running, total }) {
    const { online, simultaneous, waiting } = tracker;
    const problem = [text.offline, waiting && text.clicks(waiting)].filter(Boolean).join(', ');
    write($('#count'), text.running(running.size));
    write($('#status'), !online ? problem : simultaneous === false ? text.oneAtATime : text.today);
    write($('#total'), clock(total));
    label($('#stop-all'), text.stopAll);
    $('#stop-all').disabled = !running.size;
  }

  // Notices

  const when = (time) => {
    const today = time >= startOfDay(Date.now());
    const format = { timeStyle: 'medium', ...(!today && { dateStyle: 'short' }) };
    return new Intl.DateTimeFormat(language, format).format(time);
  };
  const nameOf = (id) => `“${tracker.tasks.find((task) => task.id === id)?.name ?? `#${id}`}”`;

  function explain(notice) {
    if (notice.type === 'overlap')
      return text.overlap(nameOf(notice.taskId), when(notice.from), when(notice.to));
    const reason = notice.code === 'time-zone' ? text.timeZone : notice.reason;
    return (notice.click === 'start' ? text.refusedStart : text.refusedStop)(nameOf(notice.taskId), reason);
  }

  function showNotices({ running }) {
    const notices = store.list('notices').map(([key, notice]) => ({
      message: explain(notice),
      buttons: () => [button(text.dismiss, () => (store.set(key), show()))],
    }));
    const watching =
      ready && presence.settings.on && hasMouse() && [...running.values()].some(({ own }) => own);
    if (watching && !beeper.unlocked) notices.push({ message: text.soundLocked, buttons: () => [] });
    if (watching && permission === 'prompt' && !store.get('no-computer')) {
      const refuse = () => (store.set('no-computer', true), show());
      const buttons = () => [button(text.computerAllow, allowComputer), button(text.notNow, refuse)];
      notices.push({ message: text.computerOffer, buttons });
    }
    const signature = notices.map(({ message }) => message).join('\n');
    if ($('#notices').dataset.shown === signature) return;
    $('#notices').dataset.shown = signature;
    $('#notices').replaceChildren(
      ...notices.map(({ message, buttons }) => {
        const [notice, words] = [document.createElement('p'), document.createElement('span')];
        words.textContent = message;
        notice.append(words, ...buttons());
        return notice;
      }),
    );
  }

  async function allowComputer() {
    await computer.ask();
    permission = await computer.permission();
    show();
  }

  // Presence

  const alerts = {
    countdown: () => ({ title: text.areYouThere, actions: [[text.here, () => presence.sign()]] }),
    question: () => ({
      title: text.away,
      actions: [
        [text.stopAt(when(presence.question)), () => presence.answer(true)],
        [text.keep, () => presence.answer(false)],
      ],
    }),
    stopped: () => ({
      title: text.stoppedTitle,
      actions: [
        [text.restart, restart],
        [text.close, () => presence.forgetStopped()],
      ],
    }),
  };

  function restart() {
    for (const taskId of presence.stopped.tasks) tracker.start(taskId);
    presence.forgetStopped();
  }

  function showAlert({ running }) {
    const dialog = $('#alert');
    const { countdown, question, stopped } = presence;
    const kind = countdown ? 'countdown' : question ? 'question' : stopped ? 'stopped' : '';
    const left = clock(Math.max(0, (countdown - Date.now()) / SECOND)).slice(3);
    document.title = countdown
      ? `${left} · ${text.areYouThere}`
      : `${running.size ? `(${running.size}) ` : ''}Cattr Timer`;
    // The key Esc closes the window, and the question still needs an answer.
    if (dialog.className !== kind || (kind && !dialog.open)) {
      dialog.className = kind;
      dialog.close();
      if (!kind) return;
      const { title, actions } = alerts[kind]();
      $('h2', dialog).textContent = title;
      $('.actions', dialog).replaceChildren(
        ...actions.map(([caption, action], index) =>
          button(caption, () => (action(), show()), index ? '' : 'primary'),
        ),
      );
      dialog.showModal();
    }
    if (countdown) write($('p', dialog), text.countdown(left));
    else if (question) write($('p', dialog), text.question(when(question)));
    else if (stopped) write($('p', dialog), text.stopped(when(stopped.at)));
  }

  function showSettings() {
    const { on, minutes } = presence.settings;
    const dialog = $('#preferences');
    const { simultaneous } = tracker;
    $('#presence').hidden = !hasMouse();
    $('[name=on]', dialog).checked = on;
    $('[name=minutes]', dialog).value = minutes;
    const computerText = {
      granted: text.computerGranted,
      prompt: text.computerPrompt,
      denied: text.computerDenied,
    };
    $('#computer').textContent = computerText[permission] ?? text.computerMissing;
    $('#allow-computer').hidden = permission !== 'prompt';
    $('#account').textContent = text.account(session.user.name, session.server);
    $('#overlap').textContent =
      simultaneous === undefined ? text.overlapUnknown : simultaneous ? text.overlapYes : text.overlapNo;
    $('#version').textContent = `Cattr Timer ${version ?? ''}`;
  }

  // All together

  function show() {
    const state = tracker.state();
    showAlert(state);
    if (document.hidden) return;
    showTasks(state);
    showFooter(state);
    showNotices(state);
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

  tracker.addEventListener('change', show);
  tracker.addEventListener('denied', () => {
    const { waiting } = tracker;
    leave([text.expired, waiting ? text.waiting(waiting) : ''].join(' ').trim());
  });

  $('#tasks').onclick = ({ target }) => {
    const clicked = target.closest('button');
    if (!clicked) return;
    const id = Number(clicked.closest('li').dataset.id);
    if (clicked.classList.contains('time')) {
      if (tracker.state().running.has(id)) tracker.stop([id]);
      else tracker.start(id);
      return;
    }
    const stars = store.get('stars') ?? [];
    store.set('stars', stars.includes(id) ? stars.filter((star) => star !== id) : [...stars, id]);
    show();
  };
  $('#stop-all').onclick = () => tracker.stop([...tracker.state().running.keys()]);
  $('#search').oninput = show;
  $('#refresh-all').onclick = load;

  const small = window.name === SMALL_WINDOW || matchMedia('(display-mode: standalone)').matches;
  $('#open-window').hidden = small || !hasMouse();
  $('#open-window').onclick = () => window.open('./', SMALL_WINDOW, 'popup,width=460,height=620');

  $('#open-settings').onclick = () => {
    showSettings();
    $('#preferences').showModal();
  };
  $('#close-settings').onclick = () => $('#preferences').close();
  $('#test-beeps').onclick = () => beeper.test();
  $('#allow-computer').onclick = () => allowComputer().then(showSettings);
  $('#presence').onchange = () => {
    const minutes = $('[name=minutes]');
    if (minutes.validity.valid && minutes.value) {
      presence.settings = { on: $('[name=on]').checked, minutes: Number(minutes.value) };
    }
    showSettings();
    show();
  };
  $('#sign-out').onclick = async () => {
    const { waiting } = tracker;
    await cattr.signOut().catch(() => {});
    store.set('last');
    leave(waiting ? text.waiting(waiting) : '');
  };

  $('#alert').oncancel = () => presence.forgetStopped();

  // The browser only lets a page make sounds after a click or a key.
  beeper.unlock();
  for (const event of ['click', 'keydown']) addEventListener(event, () => beeper.unlock().then(show));

  $('main').hidden = false;
  show();
  await load();
  ready = true;
  if (permission === 'granted') await computer.watch();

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
    if (!document.hidden && now - loaded >= TASKS_PACE) load();
    else if (now - synced >= (document.hidden ? HIDDEN_PACE : PACE)) sync();
    show();
  };
  addEventListener('storage', ({ key }) => {
    if (key?.endsWith(':last')) {
      // The windows of this browser share what each one reads, and only one of them asks Cattr at a time.
      synced = Date.now();
      tracker.recall();
    }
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
