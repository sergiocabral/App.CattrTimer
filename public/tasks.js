import { $, buttons, label, language, placeAfter, tabNow, text, write } from './dom.js';
import { hasWords, wordsOf } from './words.js';

/** For this long after the last touch in the list, its rows stay where they are, or the next click would miss. */
const STILL = 4000;
const TAGS = 10;

const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }).compare;

/**
 * The view that looks after the tasks: the open and the closed ones, to close, open again, change and create.
 * `closed` reads the closed ones and `busy` has the tasks with a change on its way to Cattr. `on` tells whether this
 * view is the one on the screen, `change` shows everything again, and the rest is what each click does.
 */
export function taskManager({
  tracker,
  store,
  closed,
  busy,
  on,
  change,
  create,
  edit,
  close,
  reopen,
  refuse,
  leave,
}) {
  const [view, list, tabs, search, empty, filter] = [
    'view',
    'managed',
    'task-tabs',
    'search',
    'managed-empty',
    'task-filter',
  ].map((id) => $(`#${id}`));
  const rows = new Map();
  const offers = new Map();
  let tab = 'open';
  let shownTab;
  let touched = 0;

  function row(id) {
    if (!rows.has(id)) {
      const element = $('#managed-task').content.firstElementChild.cloneNode(true);
      const [name, , project, state] = element.querySelectorAll('div span');
      const [pencil, act] = element.querySelectorAll('button');
      const [tag, caption, icon] = [$('i', element), $('span', act), $('use', act)];
      element.dataset.id = id;
      rows.set(id, { element, name, tag, project, state, pencil, act, caption, icon });
    }
    return rows.get(id);
  }

  /** A row that is one button, such as the one that creates a task. */
  function offer(key, caption, action, icon = 'new') {
    if (!offers.has(key)) {
      const element = $('#row-button').content.firstElementChild.cloneNode(true);
      element.className = 'offer';
      element.dataset.offer = key;
      offers.set(key, { element });
    }
    const item = offers.get(key);
    item.action = action;
    write($('span', item.element), caption);
    $('use', item.element).setAttribute('href', `#icon-${icon}`);
    item.element.classList.toggle('busy', icon === 'refresh' && closed.reading);
    return item.element;
  }

  function fill(task) {
    const { element, name, tag, project, state, pencil, act, caption, icon } = row(task.id);
    const locked = task.locked ? ` ${text.mayNotChange}` : '';
    const does = task.closed ? text.reopenNamed : task.run ? text.stopAndClose : text.closeNamed;
    rows.get(task.id).task = task;
    element.classList.toggle('running', Boolean(task.run));
    element.classList.toggle('shut', Boolean(task.closed));
    element.ariaBusy = String(busy.has(task.id));
    tag.dataset.tag = (task.projectId ?? 0) % TAGS;
    write(name, task.name);
    name.title = task.name;
    write(project, task.project);
    write(state, task.closed ? text.closedNow : task.run ? text.runningNow : '');
    write(caption, task.closed ? text.reopenIt : text.closeIt);
    icon.setAttribute('href', task.closed ? '#icon-reopen' : '#icon-done');
    label(act, does(task.name) + locked);
    label(pencil, text.editNamed(task.name) + locked);
    // And not disabled, which would take the focus away and hide the reason.
    act.ariaDisabled = pencil.ariaDisabled = String(Boolean(task.locked));
  }

  /** The projects of the tasks that the person has, to choose one of them. */
  function showFilter(chosen) {
    const known = [...tracker.projects, chosen].filter(Boolean).map(({ id, name }) => [id, name]);
    for (const { projectId, project } of [...tracker.tasks, ...tracker.others, ...closed.tasks]) {
      if (projectId) known.push([projectId, project]);
    }
    const projects = [...new Map(known)].sort(([, a], [, b]) => compare(a, b));
    const signature = JSON.stringify(projects);
    if (filter.dataset.shown !== signature) {
      filter.dataset.shown = signature;
      const all = new Option(text.allProjects, '');
      filter.replaceChildren(all, ...projects.map(([id, name]) => new Option(name, id)));
    }
    const value = String(chosen?.id ?? '');
    if (filter.value !== value) filter.value = value;
    filter.parentElement.classList.toggle('chosen', Boolean(chosen));
  }

  /** Changes the rows without taking the keyboard from where it is. */
  function place(wanted) {
    const shown = [...list.children];
    if (wanted.length === shown.length && wanted.every((item, index) => item === shown[index])) return;
    const focused = list.contains(document.activeElement) && document.activeElement;
    const index = focused && shown.indexOf(focused.closest('li'));
    list.replaceChildren(...wanted);
    if (!focused) return;
    const near = wanted[Math.min(index, wanted.length - 1)];
    const next = focused.isConnected ? focused : near ? $('li > button, .act', near) : tabNow();
    next.focus({ preventScroll: true });
  }

  function say(message, actions = []) {
    const said = message + actions.map(([caption]) => caption).join();
    if (empty.dataset.said === said) return;
    empty.dataset.said = said;
    const [words, group] = ['p', 'div'].map((tag) => document.createElement(tag));
    words.textContent = message;
    group.className = 'actions';
    group.append(...buttons(actions));
    empty.replaceChildren(...(message ? [words, ...(actions.length ? [group] : [])] : []));
  }

  /** `ready` tells that the tasks came from Cattr at least once. */
  function show({ running }, ready) {
    const chosen = store.get('task-filter');
    const asked = search.value.trim();
    const words = wordsOf(asked);
    const wants = (task) => (!chosen || task.projectId === chosen.id) && hasWords(words, task);
    const open = new Map(tracker.tasks.map((task) => [task.id, { ...task, run: running.get(task.id) }]));
    const closedToo = tab === 'closed' || words.length > 0;
    if (closedToo) closed.ask({ words: asked, projectId: chosen?.id });
    const shut = closedToo ? closed.tasks.filter((task) => !open.has(task.id) && wants(task)) : [];
    const known = new Map([...shut.map((task) => [task.id, task]), ...open]);
    const mine = tab === 'open' || words.length ? [...open.values()].filter(wants) : [];
    mine.sort((a, b) => compare(a.name, b.name) || compare(a.project, b.project));

    const still = list.children.length > 0 && Date.now() - touched < STILL;
    const waiting = closedToo && closed.state === 'loading';
    const failed = closedToo && closed.state === 'failed';
    let wanted;
    if (still)
      wanted = [...list.children].filter((item) => !item.dataset.offer || offers.get(item.dataset.offer));
    else {
      wanted = [...mine, ...shut].map(({ id }) => row(id).element);
      if (!words.length && tab === 'open') wanted.unshift(offer('new', text.newTask, () => create()));
      if (closedToo && closed.state === 'ready' && closed.more) {
        wanted.push(offer('more', text.showMore, () => closed.next(), 'refresh'));
      }
      if (failed) wanted.push(offer('again', text.closedNotRead, () => closed.again(), 'refresh'));
      if (words.length) wanted.push(offer('create', text.createThis(asked), () => create(asked)));
    }
    for (const { dataset } of wanted) {
      if (dataset.offer) continue;
      const id = Number(dataset.id);
      // A row that stays where it was tells what became of its task: one that is not open anymore is closed.
      fill(known.get(id) ?? { ...rows.get(id).task, run: undefined, closed: true });
    }
    if (offers.has('more')) offers.get('more').element.classList.toggle('busy', closed.reading);
    place(wanted);

    const tasks = wanted.filter((item) => !item.dataset.offer).length;
    $('#timer').classList.toggle('loading', !tasks && (!ready || waiting));
    if (tasks || !ready || waiting) say('');
    else if (words.length) say(text.notFound(asked));
    else if (tab === 'closed') say(failed ? text.noAnswer : chosen ? text.noneClosedHere : text.noneClosed);
    else say(chosen ? text.noneOpenHere : text.noTasks);
    showFilter(chosen);
    showTab(words.length ? '' : tab);
  }

  /** With words in the search, the two kinds of task are on the screen, and no tab is the chosen one. */
  function showTab(value) {
    if (shownTab === value) return;
    shownTab = value;
    for (const input of tabs.querySelectorAll('input')) input.checked = input.value === value;
  }

  /** The person changed what the list shows, and it can move right away. */
  function rearrange() {
    touched = 0;
    change();
  }

  function choose(value) {
    tab = value;
    search.value = '';
    shownTab = undefined;
    if (tab === 'closed') closed.again();
    rearrange();
    view.scrollTop = 0;
  }

  list.onclick = ({ target }) => {
    const clicked = target.closest('button');
    if (!clicked) return;
    const { offer: key, id } = clicked.closest('li').dataset;
    if (key) return offers.get(key).action();
    const { task } = rows.get(Number(id));
    if (busy.has(task.id)) return;
    if (task.locked) refuse(task);
    else if (clicked.classList.contains('edit')) edit(task);
    else if (task.closed) reopen(task);
    else close(task);
  };
  for (const event of ['pointerdown', 'pointermove', 'keydown']) {
    list.addEventListener(event, () => (touched = Date.now()), { passive: true });
  }

  search.addEventListener('input', () => on() && rearrange());
  tabs.onchange = ({ target }) => choose(target.value);
  filter.onchange = () => {
    const [{ value, text: name }] = filter.selectedOptions;
    store.set('task-filter', value ? { id: Number(value), name } : undefined);
    rearrange();
    view.scrollTop = 0;
  };

  // With the keyboard: write to search, go up and down through the tasks, and Esc goes back to the timer.
  addEventListener('keydown', (event) => {
    const { key, target, ctrlKey, metaKey, altKey, defaultPrevented } = event;
    if (!on() || ctrlKey || metaKey || altKey || defaultPrevented || target.closest('dialog')) return;
    if (key === 'Escape') {
      event.preventDefault();
      if (!search.value) return leave();
      search.value = '';
      rearrange();
      search.focus();
    } else if (target === search || list.contains(target)) {
      const next = placeAfter(event, search, [list], target.closest('.edit') ? '.edit' : 'li > button, .act');
      const words = key === 'Enter' && target === search && search.value.trim();
      const only = words && !list.querySelector('[data-id]');
      if (next || only) event.preventDefault();
      if (only) create(words);
      else if (next) next.focus();
    }
    if (key.length === 1 && key !== ' ' && target !== search && target !== filter) search.focus();
  });

  return {
    show,
    /** The view comes to the screen, with what Cattr has now. */
    enter() {
      shownTab = undefined;
      touched = 0;
      if (tab === 'closed' || search.value.trim()) closed.again();
      tracker.loadProjects().then(change, () => {});
    },
    /** Shows all the closed tasks that have the words of the search. */
    seeClosed() {
      tab = 'closed';
    },
  };
}
