import { $, buttons, label, language, text, when, write } from './dom.js';
import { SECOND, clock } from './time.js';

/** For this long after the last touch in the list, its rows stay where they are, or the next click would miss. */
const STILL = 4 * SECOND;
const TAGS = 10;

/** What each tab shows, besides the running tasks, which are in all of them. */
const TABS = {
  all: ({ open }) => open,
  today: ({ seconds }) => seconds > 0,
  running: () => false,
};

const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }).compare;
const plain = (words) => words.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The tasks, with the tabs, the search and the stars. `memory` is where the chosen tab stays, `change` shows
 * everything again and `create` opens the form of a new task.
 */
export function taskList({ tracker, store, memory, change, create }) {
  const [view, list, tabs, search, empty] = ['view', 'tasks', 'tabs', 'search', 'empty'].map((id) =>
    $(`#${id}`),
  );
  const rows = new Map();
  let tab = store.get(memory) ?? 'all';
  let shownTab;
  let touched = 0;

  function row(id) {
    if (!rows.has(id)) {
      const element = $('#task').content.firstElementChild.cloneNode(true);
      const [name, , project, unseen] = element.querySelectorAll('span');
      const [star, time] = element.querySelectorAll('button');
      const [tag, since] = [$('i', element), $('time', element)];
      element.dataset.id = id;
      rows.set(id, { element, name, tag, project, since, unseen, star, time });
    }
    return rows.get(id);
  }

  /** The open tasks and the others that are running or have time today, closed in the panel for example. */
  function known({ running, seconds }) {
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
      Object.assign(task, { run, rank, starred: star >= 0, seconds: seconds.get(id) ?? 0 });
    }
    return tasks;
  }

  const wordsOf = () => plain(search.value).split(/\s+/).filter(Boolean);

  function chosen(tasks) {
    const words = wordsOf();
    const shows = words.length ? () => true : TABS[tab]; // The search looks everywhere, whatever the tab.
    return [...tasks.values()]
      .filter((task) => task.run || shows(task))
      .filter(({ name, project }) => words.every((word) => plain(`${name} ${project}`).includes(word)))
      .sort((a, b) => a.rank - b.rank || compare(a.name, b.name) || compare(a.project, b.project));
  }

  function fill(task) {
    const { element, name, tag, project, since, unseen, star, time } = row(task.id);
    const minutes = Math.floor(task.seconds / 60);
    element.classList.toggle('running', Boolean(task.run));
    tag.dataset.tag = (task.projectId ?? 0) % TAGS;
    write(name, task.name);
    name.title = task.name;
    write(project, task.project);
    write(since, task.run ? text.since(when(task.run.startedAt, 'short')) : '');
    write(unseen, text.spent(Math.floor(minutes / 60), minutes % 60));
    write(time, clock(task.seconds));
    label(time, task.run ? text.stop(task.name) : text.start(task.name));
    label(star, text.star(task.name));
    star.ariaPressed = String(task.starred);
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
    const see = [text.seeAll, () => choose('all')];
    const [message, action] = asked
      ? [text.notFound(asked), [text.createThis(asked), () => create(asked)]]
      : tab === 'all' || !tracker.tasks.length
        ? [text.noTasks, [text.newTask, () => create()]]
        : [tab === 'today' ? text.nothingToday : text.running(0), see];
    $('#timer').classList.toggle('loading', !shown && !ready);
    list.hidden = !shown && ready;
    // The place is always in the page, or whoever listens to it would not hear a message that shows up.
    const said = shown || !ready ? '' : message;
    if (empty.dataset.said === said) return;
    empty.dataset.said = said;
    const [words, group] = ['p', 'div'].map((tag) => document.createElement(tag));
    words.textContent = message;
    group.className = 'actions';
    group.append(...buttons([action]));
    empty.replaceChildren(...(said ? [words, group] : []));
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
    else choose('all');
    const { element } = row(id);
    element.classList.add('fresh');
    element.addEventListener('animationend', () => element.classList.remove('fresh'), { once: true });
    element.scrollIntoView({ block: 'center' });
  }

  list.onclick = ({ target }) => {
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
    rearrange();
  };
  for (const event of ['pointerdown', 'pointermove', 'keydown']) {
    list.addEventListener(event, () => (touched = Date.now()), { passive: true });
  }

  search.oninput = rearrange;
  tabs.onchange = ({ target }) => choose(target.value);

  // With the keyboard: write to search, and go up and down through the tasks.
  addEventListener('keydown', (event) => {
    const { key, target, ctrlKey, metaKey, altKey, defaultPrevented } = event;
    if (ctrlKey || metaKey || altKey || defaultPrevented || target.closest('dialog')) return;
    if (key === 'Escape' && search.value) {
      search.value = '';
      rearrange();
      search.focus();
    } else if (target === search || list.contains(target)) {
      const kind = target.closest('.star') ? '.star' : '.time';
      const places = [search, ...list.querySelectorAll(kind)];
      const step = { ArrowDown: 1, ArrowUp: -1, Enter: target === search && 1 }[key];
      const next = step && places[places.indexOf(target) + step];
      const words = key === 'Enter' && target === search && search.value.trim();
      if (next || words) event.preventDefault();
      if (next) next.focus();
      else if (words) create(words);
    }
    if (key.length === 1 && key !== ' ' && target !== search) search.focus();
  });

  return { show, reveal };
}
