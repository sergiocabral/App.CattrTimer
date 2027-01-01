import { $, dayName, hourOf, listed, named, showTask, text, write } from './dom.js';
import { DAY, MINUTE, dayOf, freeIn, span, startOf, startOfDay, timeAt } from './time.js';

const DAY_MINUTES = DAY / MINUTE;
/** How many of the other tasks with time there it names. */
const NAMES = 3;

const toMinutes = (value) => {
  const [hours, minutes] = value.split(':').map(Number);
  return minutes === undefined ? undefined : hours * 60 + minutes;
};
const toValue = (minutes) =>
  minutes === undefined
    ? ''
    : [Math.floor(minutes / 60), minutes % 60].map((part) => String(part).padStart(2, '0')).join(':');

/** A piece may end one second before what comes next, and the person reads the minute. */
const toMinute = (time) => Math.round(time / MINUTE) * MINUTE;
const minuteOf = (time) => new Date(time).getHours() * 60 + new Date(time).getMinutes();
const total = (pieces) => Math.round(pieces.reduce((sum, { from, to }) => sum + to - from, 0) / MINUTE);

/** The time that two stretches have in common, when it is worth a minute. */
function common(one, other) {
  const piece = { from: Math.max(one.from, other.from), to: Math.min(one.to, other.to) };
  return piece.to - piece.from >= MINUTE / 2 ? [piece] : [];
}

/**
 * The window that records time that nobody counted. It shows what will go in, never over what the task already has,
 * and asks what to do when other tasks have time there. `done` receives the task, the message and what takes the time
 * out.
 */
export function addTimeForm({ tracker, done }) {
  const dialog = $('#add-time');
  const form = $('form', dialog);
  const fields = form.elements;
  const [untilNow, seen, clash, error] = ['#until-now', '#time-seen', '#clash', '.error'].map((part) =>
    $(part, dialog),
  );
  const [whole, onlyFree] = dialog.querySelectorAll('button[value]');

  let task;
  /** The midnight of the chosen day, and whether the person chose it in the calendar. */
  let day;
  let other;
  /** The minutes of the day when the time starts and ends. */
  let start;
  let end;
  /** The length, while the person writes another start. */
  let kept;
  /** The person did not say when it started: the minutes go back from this moment. */
  let loose;
  /** What the person already has around a day, or nothing while it does not come. */
  let taken;
  let asked;
  let reading;

  const length = () =>
    start === undefined || end === undefined ? undefined : (end - start + DAY_MINUTES) % DAY_MINUTES;

  /** As in a calendar, the end goes with the start. */
  function moveStart(minutes) {
    const long = start === undefined ? kept : length();
    if (minutes === undefined) kept = long;
    else {
      if (long !== undefined) end = (minutes + long) % DAY_MINUTES;
      kept = undefined;
    }
    start = minutes;
    loose = undefined;
  }

  /** The minutes move the end. Without a start, they go back from the end or, in the day of today, from now. */
  function add(minutes) {
    const now = Math.floor(Date.now() / MINUTE) * MINUTE;
    if (start === undefined) {
      if (end === undefined && day !== startOfDay(now)) return fields.start.focus();
      loose = end === undefined ? now : timeAt(day, end);
    }
    const long = Math.min(Math.max((length() ?? 0) + minutes, 0), DAY_MINUTES - 1);
    if (loose) {
      const from = loose - long * MINUTE;
      [day, start, end] = [startOfDay(from), minuteOf(from), minuteOf(loose)];
    } else end = (start + long) % DAY_MINUTES;
  }

  /** What the fields ask for: the `pieces` that go in, or why nothing does. */
  function look() {
    const now = Date.now();
    if (!fields.date.hidden && !fields.date.value) return { hint: text.askDay };
    if (start === undefined) return { hint: day === startOfDay(now) ? text.askStartToday : text.askStart };
    if (!length()) return { hint: text.askEnd };
    const nextDay = end < start;
    const stretch = { from: timeAt(day, start), to: timeAt(startOfDay(day, nextDay ? 1 : 0), end) };
    if (stretch.to > now) return { problem: nextDay ? text.endsBefore : text.notYet };
    const own = (taken ?? []).filter(({ taskId }) => taskId === task.id);
    const pieces = freeIn(stretch, own);
    if (!pieces.length) return { problem: text.hasAll };
    const others = (taken ?? []).filter(({ taskId }) => taskId !== task.id);
    const clashes = new Map();
    for (const one of others) {
      const parts = pieces.flatMap((piece) => common(one, piece));
      const before = clashes.get(one.taskId)?.parts ?? [];
      if (parts.length) clashes.set(one.taskId, { ...one, parts: [...before, ...parts] });
    }
    const free = clashes.size ? freeIn(stretch, [...own, ...others]) : pieces;
    const one = clashes.size > 0 && tracker.simultaneous === false;
    if (one && !free.length) return { problem: text.noFree, clashes };
    return {
      pieces: one ? free : pieces,
      free,
      clashes,
      one,
      rest: own.length > 0 && total(pieces) < length(),
    };
  }

  function phrase({ pieces, one, rest }) {
    const near = pieces.map((piece) => ({ from: toMinute(piece.from), to: toMinute(piece.to) }));
    const [{ from, to }] = near;
    const until = startOfDay(to) === startOfDay(from) ? hourOf(to) : `${hourOf(to)} (${dayName(to)})`;
    const time = span(total(pieces));
    const parts = near.map((piece) => `${hourOf(piece.from)}–${hourOf(piece.to)}`);
    const words =
      near.length === 1
        ? text.addWhole(time, dayName(from), hourOf(from), until)
        : text.addParts(time, dayName(from), listed(parts));
    return [words, one ? text.onlyOne : rest ? text.hasRest : ''].filter(Boolean).join(' ');
  }

  function showClashes(clashes = new Map()) {
    const tasks = [...clashes.values()];
    const names = tasks.slice(0, NAMES).map((one) => `${named(one)}: ${span(total(one.parts))}`);
    if (tasks.length > NAMES) names.push(text.andOthers(tasks.length - NAMES));
    const said = names.join('\n');
    if (clash.dataset.said === said) return;
    clash.dataset.said = said;
    const [title, list] = ['p', 'ul'].map((tag) => document.createElement(tag));
    title.textContent = text.clash(tasks.length);
    list.append(...names.map((name) => Object.assign(document.createElement('li'), { textContent: name })));
    clash.replaceChildren(...(tasks.length ? [title, list] : []));
  }

  function show() {
    const now = Date.now();
    const today = startOfDay(now);
    const place = { [today]: 'today', [startOfDay(now, -1)]: 'yesterday' }[day];
    if (asked !== day) read();
    fields.day.value = other ? 'other' : (place ?? 'other');
    fields.date.hidden = fields.day.value !== 'other';
    fields.date.max = dayOf(today);
    for (const [field, value] of [
      [fields.date, dayOf(day)],
      [fields.start, toValue(start)],
      [fields.end, toValue(end)],
    ]) {
      // Who is in the middle of writing an hour does not lose what is there.
      if (field.value !== value && !(field === fields.date && !field.value)) field.value = value;
    }
    untilNow.disabled = day !== today && !(start !== undefined && now - timeAt(day, start) < DAY);
    const result = look();
    const { pieces, free, clashes, one, hint, problem } = result;
    write(seen, pieces ? phrase(result) : (problem ?? hint));
    seen.classList.toggle('problem', Boolean(problem));
    showClashes(clashes);
    whole.ariaDisabled = String(!pieces);
    write(whole, clashes?.size && !one && pieces ? text.countAll(clashes.size) : text.addIt);
    onlyFree.hidden = !clashes?.size || one || !pieces || !free.length;
    if (!onlyFree.hidden) write(onlyFree, text.onlyFree(span(total(free))));
  }

  /** Asks Cattr what the person already has in the day, and in the next one: a stretch may cross midnight. */
  function read() {
    const mine = (asked = day);
    taken = undefined;
    reading = tracker.taken(day, startOfDay(day, 2)).then((found) => {
      if (mine !== asked) return;
      taken = found;
      if (dialog.open) show();
    });
    reading.catch(() => {}); // Who adds the time hears of it.
  }

  function open(wanted) {
    task = wanted;
    day = startOfDay(Date.now());
    other = false;
    start = end = kept = loose = asked = undefined;
    error.textContent = '';
    fields.start.value = fields.end.value = '';
    showTask($('.about', dialog), task);
    dialog.showModal();
    show();
    $('.body', dialog).scrollTop = 0;
    fields.start.focus();
  }

  form.oninput = ({ target }) => {
    error.textContent = '';
    if (target === fields.start) moveStart(toMinutes(target.value));
    else if (target === fields.end) [end, loose] = [toMinutes(target.value)];
    else if (target === fields.date) day = startOf(target.value) ?? day;
    else {
      other = target.value === 'other';
      loose = undefined;
      if (other) fields.date.value = dayOf(day);
      else day = startOfDay(Date.now(), target.value === 'today' ? 0 : -1);
    }
    show();
    if (target.value === 'other') {
      fields.date.focus();
      try {
        fields.date.showPicker();
      } catch {} // This browser only opens it with a click in the field.
    }
  };

  $('.steps', dialog).onclick = ({ target }) => {
    const button = target.closest('button');
    if (!button) return;
    error.textContent = '';
    if (button === untilNow) [end, loose] = [minuteOf(Date.now())];
    else add(Number(button.dataset.minutes));
    show();
  };

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (whole.disabled) return;
    const mine = task;
    const warned = clash.childElementCount > 0;
    error.textContent = '';
    whole.disabled = onlyFree.disabled = true;
    try {
      await reading;
      const { pieces, free, clashes } = look();
      show();
      if (!pieces) return (start === undefined ? fields.start : fields.end).focus();
      if (clashes.size && !warned) return; // They have just shown up, and the person decides first.
      const wanted = event.submitter === onlyFree ? free : pieces;
      const undo = await tracker.addTime(mine.id, wanted);
      if (task === mine) dialog.close();
      done(mine, text.added(span(total(wanted)), named(mine)), undo);
    } catch (failure) {
      const reasons = { 'authorization.forbidden': text.mayNotAdd };
      error.textContent =
        failure.kind === 'refused' ? (reasons[failure.code] ?? failure.reason) : text.notAdded;
      read(); // The answer may be what got lost.
    } finally {
      whole.disabled = onlyFree.disabled = false;
    }
  };

  $('.close', dialog).onclick = () => dialog.close();

  return { open };
}
