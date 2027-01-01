import { paint } from './colors.js';
import { $, buttons, moment, periodName, shortDay, text } from './dom.js';
import { addUp, piecesOf } from './report.js';
import { dayOf, span, startOf, startOfDay, startOfMonth } from './time.js';

/** The ring of the chart, with the numbers around it, in the units of its picture. */
const SIDE = 240;
const MIDDLE = SIDE / 2;
const RADIUS = 74;
const WIDTH = 30;
const NUMBERS = 105;
/** The space between two pieces, as a part of the whole circle. */
const GAP = 2 / (2 * Math.PI * RADIUS);
/** Beside a smaller piece there is no room for its number. The table has it. */
const NUMBERED = 5;

function create(tag, { text: words, ...more } = {}, ...children) {
  const element = Object.assign(document.createElement(tag), more);
  if (words !== undefined) element.textContent = words;
  element.append(...children);
  return element;
}

function draw(tag, attributes, ...children) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

/** The square with the color of a project, or with the one that a task has in the chart. */
function mark(tag) {
  const square = create('i');
  if (tag) square.dataset.tag = tag;
  return square;
}

const share = (percent) => (percent ? `${percent}%` : '<1%');

/** The pieces go around the circle from the top, and the whole time is in the middle. */
function donut(pieces, total) {
  const ring = draw('g', { 'stroke-width': WIDTH });
  const numbers = [];
  /** A point of the circle, where `part` of the way around ends. */
  const point = (part, radius) => {
    const angle = 2 * Math.PI * part;
    return [MIDDLE + radius * Math.sin(angle), MIDDLE - radius * Math.cos(angle)];
  };
  let before = 0;
  for (const { name, minutes, percent, tag } of pieces) {
    const part = minutes / total;
    const middle = before + part / 2;
    const half = Math.max(part - GAP, GAP / 2) / 2;
    const [from, to] = [middle - half, middle + half].map((place) => point(place, RADIUS).join(' '));
    const arc = `M ${from} A ${RADIUS} ${RADIUS} 0 ${half > 0.25 ? 1 : 0} 1 ${to}`;
    const alone = pieces.length === 1;
    const piece = alone ? draw('circle', { cx: MIDDLE, cy: MIDDLE, r: RADIUS }) : draw('path', { d: arc });
    if (tag) piece.dataset.tag = tag;
    piece.append(draw('title', {}, `${name}: ${span(minutes)} (${share(percent)})`));
    ring.append(piece);
    if (percent >= NUMBERED && !alone) {
      const [x, y] = point(middle, NUMBERS);
      numbers.push(draw('text', { x, y }, share(percent)));
    }
    before += part;
  }
  const [most, rest] = span(total).match(/\d+ \w+/g);
  return create(
    'div',
    { className: 'donut' },
    draw('svg', { viewBox: `0 0 ${SIDE} ${SIDE}`, 'aria-hidden': true }, ring, ...numbers),
    create('p', {}, create('strong', { text: most }), ...(rest ? [' ', create('span', { text: rest })] : [])),
  );
}

function table(pieces, total) {
  const row = ({ name, minutes, percent }, ...before) =>
    create(
      'tr',
      {},
      create('th', { scope: 'row' }, create('div', {}, ...before, create('span', { text: name }))),
      create('td', { text: span(minutes) }),
      create('td', { text: share(percent) }),
    );
  return create(
    'table',
    {},
    create('tbody', {}, ...pieces.map((piece) => row(piece, mark(piece.tag)))),
    create('tfoot', {}, row({ name: text.total, minutes: total, percent: 100 })),
  );
}

/** The lines of a description. The notes are a list, where each day is written as the person writes it. */
function written(lines) {
  const parts = [];
  for (const line of lines.split('\n').filter((words) => words.trim())) {
    const [, item] = line.match(/^\s*[-*•]\s+(.+)$/) ?? [];
    if (!item) {
      parts.push(create('p', { text: line }));
      continue;
    }
    if (parts.at(-1)?.tagName !== 'UL') parts.push(create('ul'));
    const [, day, words] = item.match(/^(\d{4}-\d\d-\d\d): (.+)$/) ?? [];
    const date = day && create('time', { dateTime: day, text: shortDay(startOf(day)) });
    parts.at(-1).append(create('li', {}, ...(day ? [date, ` ${words}`] : [item])));
  }
  return create('div', { className: 'notes' }, ...parts);
}

/** The time of a project or of a task, at the other side of its name. */
const hours = (minutes) => create('span', { className: 'hours', text: span(minutes) });

const areSame = (one, other) => one?.from === other?.from && one?.to === other?.to;

/**
 * The view with the hours of a period, to send to who has to see them. `person` is whose hours they are, `on` tells
 * whether this view is the one on the screen, and `leave` goes back to the timer.
 */
export function reportPage({ tracker, filter, store, person, on, change, leave }) {
  const [page, state, tabs, days, remark, paper] = [
    '#report',
    '#report-state',
    '#report-tabs',
    '#report-days',
    '#report-remark',
    '#print-report',
  ].map((id) => $(id));
  const [first, last] = days.querySelectorAll('input');

  /** The hours that came last, with their period. */
  let found;
  /** The period that is on its way, and the one that did not come. */
  let reading;
  let failed;
  /** The sums on the page, and what they are made from. */
  let sums;
  let shown;
  let said;
  let tab;

  /** What the person chose last: `{ kind, first, last }`, where the days are only of their own choice. */
  const chosen = () => store.get('report') ?? { kind: 'month' };

  /** The chosen period, from a midnight to another, or nothing if its days are not right. */
  function period() {
    const now = Date.now();
    const choice = chosen();
    if (choice.kind === 'today') return { from: startOfDay(now), to: startOfDay(now, 1) };
    if (choice.kind === 'month') return { from: startOfMonth(now), to: startOfMonth(now, 1) };
    if (choice.kind === 'last') return { from: startOfMonth(now, -1), to: startOfMonth(now) };
    const [from, until] = [choice.first, choice.last].map((day) => startOf(day || ''));
    return from <= until ? { from, to: startOfDay(until, 1) } : undefined;
  }

  async function read() {
    const mine = period();
    if (!mine) return;
    reading = mine;
    failed = undefined;
    const worked = await tracker.worked(mine.from, mine.to).catch(() => {});
    if (reading !== mine) return; // Another one took its place.
    reading = undefined;
    if (areSame(mine, period())) {
      if (worked) [found, shown] = [{ ...mine, ...worked }];
      else failed = mine;
    }
    change();
  }

  function build() {
    const { projects, minutes, together } = sums;
    const { pieces, rest } = piecesOf(projects);
    const alone = projects.length === 1;
    const others = alone ? text.otherTasks : text.otherProjects;
    const own = rest ? pieces.slice(0, -1) : pieces;
    const tags = paint(
      own.map(({ id }) => id),
      rest > 0,
    );
    /** A project that the person does not take part in anymore comes without its name. */
    const nameOf = ({ name }) => name || text.unknownProject;
    const parts = own.map((piece, index) => ({ ...piece, name: nameOf(piece), tag: tags[index] }));
    if (rest) parts.push({ ...pieces.at(-1), name: others(rest) });
    /** The color that a project has in the chart, or a task if the chart is about the tasks. */
    const markOf = ({ id }) => mark(parts.find((part) => part.id === id)?.tag);
    const until = found.at < found.to && text.until(moment(found.at));
    const words = remark.value.trim();

    const entry = (task) =>
      create(
        'div',
        { className: 'entry' },
        create('h4', {}, ...(alone ? [markOf(task)] : []), create('span', { text: task.name })),
        hours(task.minutes),
        ...(task.notes ? [written(task.notes)] : []),
      );
    const work = projects.map((project) => {
      const name = create('span', { text: nameOf(project) });
      const title = create('h3', {}, ...(alone ? [] : [markOf(project)]), name, hours(project.minutes));
      return create('section', {}, title, ...project.tasks.map(entry));
    });
    page.replaceChildren(
      create(
        'div',
        { className: 'heading' },
        create('p', { text: text.hoursReport }),
        create('h2', { text: periodName(found.from, found.to) }),
        create('p', { text: [person, filter.name, until].filter(Boolean).join(' · ') }),
      ),
      create('div', { className: 'split' }, donut(parts, minutes), table(parts, minutes)),
      ...(together ? [create('p', { className: 'together', text: text.together })] : []),
      ...(words ? [create('p', { className: 'remark', text: words })] : []),
      ...work,
    );
  }

  /** What there is to say over the report, or in the place of it. */
  function say(message, actions = []) {
    if (said === message) return;
    said = message;
    const after = () => $('input:checked', tabs).focus(); // The button leaves.
    state.replaceChildren(
      ...(message ? [create('p', { text: message })] : []),
      ...(actions.length ? [create('div', { className: 'actions' }, ...buttons(actions, after))] : []),
    );
  }

  function show() {
    const { kind, ...chosenDays } = chosen();
    const wanted = period();
    if (wanted && ![found, reading, failed].some((one) => areSame(one, wanted))) read();
    // In the middle of a click the browser already changed it, and has not told it yet.
    if (tab !== kind) $(`[value=${(tab = kind)}]`, tabs).checked = true;
    days.hidden = kind !== 'custom';
    for (const [name, field] of Object.entries({ first, last })) {
      if (chosenDays[name] && field !== document.activeElement) field.value = chosenDays[name];
    }
    // Until another period comes, the one from before stays, and its look tells that it is not the new one.
    const old = !areSame(found, wanted);
    const some = found && wanted && !(old && failed);
    if (some) {
      const signature = JSON.stringify([filter.projectIds, filter.name, remark.value]);
      if (shown !== signature) {
        shown = signature;
        sums = addUp(found, filter.projectIds);
        if (sums.minutes) build();
      }
    }
    page.hidden = !some || !sums.minutes;
    page.ariaBusy = String(old);
    paper.disabled = page.hidden || old;
    if (!wanted) say(first.value && last.value ? text.endsBefore : text.askDay);
    else if (failed) say(text.noAnswer, [[text.tryAgain, () => (read(), change())]]);
    else if (!some) say(text.loading);
    else if (sums.minutes) say('');
    else if (filter.name) say(text.noHoursHere, [[text.allProjects, filter.clear]]);
    else say(text.noHours);
  }

  tabs.onchange = ({ target: { value: kind } }) => {
    if (kind === 'custom' && !(first.value && last.value)) {
      // The days start as the ones on the screen, without any that has not come yet.
      const { from, to } = period();
      [first.value, last.value] = [from, Math.min(to - 1, Date.now())].map(dayOf);
    }
    tab = kind;
    store.set('report', { kind, ...(kind === 'custom' && { first: first.value, last: last.value }) });
    change();
  };

  days.oninput = () => {
    // While the year is being typed, the field has one of many centuries ago.
    const [from, until] = [first, last].map((field) => (field.validity.valid ? field.value : ''));
    store.set('report', { kind: 'custom', first: from, last: until });
    change();
  };

  remark.value = store.get('report-remark') ?? '';
  remark.oninput = () => {
    store.set('report-remark', remark.value || undefined);
    change();
  };

  paper.onclick = () => print();
  // The browser gives the name of the page to the file.
  addEventListener('beforeprint', () => {
    if (on() && !page.hidden) {
      document.title = [text.hoursReport, filter.name, periodName(found.from, found.to)]
        .filter(Boolean)
        .join(' - ');
    }
  });

  addEventListener('keydown', ({ key, target, defaultPrevented }) => {
    if (on() && key === 'Escape' && !defaultPrevented && !target.closest('dialog')) leave();
  });

  return { show, rearrange: change, enter: read, again: read };
}
