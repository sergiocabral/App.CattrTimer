import { tagOf } from './colors.js';
import { $, buttons, byProject, label, placeAfter, text, when, write } from './dom.js';
import { DAY, SECOND, clock } from './time.js';
import { hasWords, wordsOf as toWords } from './words.js';

/** For this long after the last touch in the list, its rows stay where they are, or the next click would miss. */
const STILL = 4 * SECOND;
/** How many closed tasks the search shows before it sends to the view of the tasks. */
const FOUND = 5;

/** How many open tasks the tab of the recent ones always has, even after a long time without using any. */
const LATEST = 5;

/** What each tab shows, besides the running tasks, which are in all of them. */
const TABS = {
  all: ({ open }) => open,
  recent: ({ recent }) => recent,
  running: () => false,
};

const byPlace = (a, b) => a.rank - b.rank || byProject(a, b);
/** What is running comes first, and the last one to start before the others. */
const byUse = (a, b) => (b.run?.startedAt ?? 0) - (a.run?.startedAt ?? 0) || b.used - a.used || byPlace(a, b);

/**
 * The tasks, with the tabs, the search, the filter and the stars. `memory` is where the chosen tab stays, `change`
 * shows everything again and `create` opens the form of a new task. `on` tells whether this view is the one on the
 * screen. The buttons of a task open what writes a `note` and what adds time to it. A search that finds no open task
 * shows the `closed` ones, to `reopen` one or to `manage` them all.
 */
export function taskList({
  tracker,
  store,
  memory,
  filter,
  on,
  change,
  create,
  note,
  addTime,
  closed,
  busy,
  reopen,
  manage,
}) {
  const [view, list, tabs, search, empty] = ['view', 'tasks', 'tabs', 'search', 'empty'].map((id) =>
    $(`#${id}`),
  );
  const rows = new Map();
  let tab = store.get(memory) ?? 'all';
  if (!(tab in TABS)) tab = 'recent'; // Before, there was a tab of today in its place.
  let shownTab;
  let touched = 0;

  function row(id) {
    if (!rows.has(id)) {
      const element = $('#task').content.firstElementChild.cloneNode(true);
      const [name, , project, unseen] = element.querySelectorAll('span');
      const [star, pencil, more, time] = element.querySelectorAll('button');
      const [tag, since] = [$('i', element), $('time', element)];
      element.dataset.id = id;
      rows.set(id, { element, name, tag, project, since, unseen, star, pencil, more, time });
    }
    return rows.get(id);
  }

  /** The open tasks and the others that are running or had some use in the last day, closed in the panel for example. */
  function known({ running, seconds, used }) {
    const tasks = new Map([...tracker.others, ...tracker.tasks].map((task) => [task.id, { ...task }]));
    for (const { id } of tracker.tasks) tasks.get(id).open = true;
    for (const [id, { name, project = '', projectId }] of running) {
      if (!tasks.has(id)) tasks.set(id, { id, name: name || `#${id}`, project, projectId });
    }
    const stars = store.get('stars') ?? [];
    for (const [id, task] of tasks) {
      const star = stars.indexOf(id);
      const run = running.get(id);
      const rank = run && !task.open ? -1 : star < 0 ? stars.length : star;
      Object.assign(task, {
        run,
        rank,
        starred: star >= 0,
        seconds: seconds.get(id) ?? 0,
        used: used.get(id) ?? 0,
      });
    }
    return tasks;
  }

  const wordsOf = () => toWords(search.value);

  /** A running task is always in sight, whatever the filter: nobody would remember to stop it. */
  function chosen(tasks) {
    const words = wordsOf();
    const { projectIds } = filter;
    const some = [...tasks.values()].filter(
      ({ run, projectId }) => run || !projectIds || projectIds.includes(projectId),
    );
    const latest = some
      .filter(({ open, used }) => open && used)
      .sort((a, b) => b.used - a.used)
      .slice(0, LATEST);
    const since = Date.now() - DAY;
    for (const task of some) task.recent = task.used > since || latest.includes(task);
    const shows = words.length ? () => true : TABS[tab]; // The search looks everywhere, whatever the tab.
    return some
      .filter((task) => task.run || shows(task))
      .filter((task) => hasWords(words, task))
      .sort(!words.length && tab === 'recent' ? byUse : byPlace);
  }

  function fill(task) {
    const { element, name, tag, project, since, unseen, star, pencil, more, time } = row(task.id);
    const minutes = Math.floor(task.seconds / 60);
    rows.get(task.id).task = task;
    element.classList.toggle('running', Boolean(task.run));
    tag.dataset.tag = tagOf(task.projectId);
    write(name, task.name);
    name.title = task.name;
    write(project, task.project);
    write(since, task.run ? text.since(when(task.run.startedAt, 'short')) : '');
    write(unseen, text.spent(Math.floor(minutes / 60), minutes % 60));
    write(time, clock(task.seconds));
    label(time, task.run ? text.stop(task.name) : text.start(task.name));
    label(star, text.star(task.name));
    star.ariaPressed = String(task.starred);
    label(pencil, text.note(task.name) + (task.locked ? ` ${text.mayNotChange}` : ''));
    pencil.ariaDisabled = String(Boolean(task.locked));
    label(more, text.addTime(task.name));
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
    const next = focused.isConnected ? focused : near ? $('.time', near) : $('input:checked', tabs);
    next.focus({ preventScroll: true });
  }

  function showEmpty(shown, ready) {
    const asked = search.value.trim();
    const { projectIds } = filter;
    const every = [text.allProjects, () => filter.clear()];
    const see = [text.seeAll, () => choose('all')];
    const [message, ...actions] = asked
      ? [text.notFound(asked), [text.createThis(asked), () => create(asked)], ...(projectIds ? [every] : [])]
      : !tracker.tasks.length || (tab === 'all' && !projectIds)
        ? [text.noTasks, [text.newTask, () => create()]]
        : tab === 'running'
          ? [text.running(0), see]
          : [tab === 'all' ? text.noneOpenHere : text.nothingRecent, projectIds ? every : see];
    $('#timer').classList.toggle('loading', !shown && !ready);
    list.hidden = !shown && ready;
    // The closed tasks with these words come before the offer to create one more.
    const looks = !shown && ready && asked.length > 1;
    if (looks) closed.ask({ words: asked, projectIds });
    const waits = looks && closed.state === 'loading';
    const all = looks ? closed.tasks.filter((task) => hasWords(wordsOf(), task)) : [];
    const found = all.slice(0, FOUND);
    const rest = looks && (all.length > FOUND || closed.more);
    // The place is always in the page, or whoever listens to it would not hear a message that shows up.
    const words = found.length ? text.onlyClosed(asked) : message;
    const state = found.map(({ id }) => [id, busy.has(id)]);
    const said = shown || !ready ? '' : JSON.stringify([words, state, rest, waits, actions]);
    if (empty.dataset.said === said) return;
    const focused = empty.contains(document.activeElement);
    empty.dataset.said = said;
    const [saying, group] = ['p', 'div'].map((tag) => document.createElement(tag));
    saying.textContent = words;
    group.className = 'actions';
    // While the closed ones do not come, no button: it would move under the click.
    if (!waits) group.append(...buttons([...actions, ...(rest ? [[text.seeClosed, () => manage()]] : [])]));
    const tasks = document.createElement('ul');
    tasks.className = 'found';
    for (const task of found) {
      const [item, names, name, project, button] = ['li', 'div', 'span', 'span', 'button'].map((tag) =>
        document.createElement(tag),
      );
      name.className = 'name';
      name.textContent = task.name;
      project.className = 'project';
      project.textContent = task.project;
      names.append(name, project);
      button.type = 'button';
      button.className = 'act';
      button.textContent = text.reopenIt;
      button.ariaDisabled = String(Boolean(task.locked));
      button.ariaBusy = String(busy.has(task.id));
      label(button, text.reopenNamed(task.name) + (task.locked ? ` ${text.mayNotChange}` : ''));
      button.onclick = () => reopen(task);
      item.append(names, button);
      tasks.append(item);
    }
    empty.replaceChildren(...(said ? [saying, ...(found.length ? [tasks] : []), group] : []));
    if (focused) search.focus();
  }

  /** `ready` tells that the tasks came from Cattr at least once. */
  function show(state, ready) {
    const tasks = known(state);
    const still = list.children.length > 0 && Date.now() - touched < STILL;
    const wanted = still ? [...list.children] : chosen(tasks).map(({ id }) => row(id).element);
    for (const { dataset } of wanted) {
      const task = tasks.get(Number(dataset.id));
      if (task) fill(task);
    }
    place(wanted);
    showEmpty(wanted.length, ready);
    showTab(search.value.trim() ? 'all' : tab);
    write($('#badge'), String(state.running.size));
    $('#badge').hidden = !state.running.size;
  }

  /** Only when it is another one: in the middle of a click, it would undo the choice before the page hears of it. */
  function showTab(value) {
    if (shownTab === value) return;
    shownTab = value;
    $(`[value=${value}]`, tabs).checked = true;
  }

  /** The person changed what the list shows, and it can move right away. */
  function rearrange() {
    touched = 0;
    change();
  }

  function choose(value) {
    tab = value;
    store.set(memory, tab);
    search.value = '';
    rearrange();
    view.scrollTop = 0;
  }

  /** Brings a task that was just created to the eyes of the person. If it is running, every tab has it. */
  function reveal(id) {
    search.value = '';
    if (tracker.state().running.has(id)) rearrange();
    else {
      const { projectId } = tracker.tasks.find((task) => task.id === id) ?? {};
      if (filter.projectIds?.includes(projectId) === false) filter.clear();
      choose('all');
    }
    const { element } = row(id);
    element.classList.add('fresh');
    element.addEventListener('animationend', () => element.classList.remove('fresh'), { once: true });
    element.scrollIntoView({ block: 'center' });
  }

  list.onclick = ({ target }) => {
    const clicked = target.closest('button');
    if (!clicked) return;
    const id = Number(clicked.closest('li').dataset.id);
    const is = (name) => clicked.classList.contains(name);
    if (is('time')) {
      if (tracker.state().running.has(id)) tracker.stop([id]);
      else tracker.start(id);
      return;
    }
    if (is('note')) return note(rows.get(id).task);
    if (is('add')) return addTime(rows.get(id).task);
    const stars = store.get('stars') ?? [];
    store.set('stars', stars.includes(id) ? stars.filter((star) => star !== id) : [...stars, id]);
    rearrange();
  };
  for (const event of ['pointerdown', 'pointermove', 'keydown']) {
    list.addEventListener(event, () => (touched = Date.now()), { passive: true });
  }

  search.addEventListener('input', () => on() && rearrange());
  tabs.onchange = ({ target }) => choose(target.value);

  // With the keyboard: write to search, and go up and down through the tasks.
  addEventListener('keydown', (event) => {
    const { key, target, ctrlKey, metaKey, altKey, defaultPrevented } = event;
    if (!on() || ctrlKey || metaKey || altKey || defaultPrevented || target.closest('dialog')) return;
    if (key === 'Escape' && search.value) {
      search.value = '';
      rearrange();
      search.focus();
    } else if (target === search || list.contains(target) || empty.contains(target)) {
      const column = ['.star', '.note', '.add'].find((kind) => target.closest(kind)) ?? '.time, .act';
      const next = placeAfter(event, search, [list, empty], column);
      const words = key === 'Enter' && target === search && search.value.trim();
      if (next || words) event.preventDefault();
      if (next) next.focus();
      else if (words) create(words);
    }
    if (key.length === 1 && key !== ' ' && !target.closest('#search, select')) search.focus();
  });

  return { show, reveal, rearrange };
}
