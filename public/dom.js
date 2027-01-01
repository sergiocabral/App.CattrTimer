import { tagOf } from './colors.js';
import { languages, pick } from './languages.js';
import { Store } from './store.js';
import { startOfDay, startOfMonth } from './time.js';

/** What this browser remembers, whoever is signed in. */
export const browser = new Store(localStorage, 'cattr-timer');

export const language = pick([browser.get('language') ?? '', ...navigator.languages]);
export const text = languages[language];

/** The alphabetical order of the language of the person, where 2 comes before 10. */
export const { compare } = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });

/** The order of the tasks: the ones of a project together. */
export const byProject = (a, b) => compare(a.project, b.project) || compare(a.name, b.name);

/** How the person knows a task, in the middle of a phrase. */
export const named = ({ name, project }) => `“${name}”${project ? ` (${project})` : ''}`;

/** Why Cattr refused to change a task. */
export const refusal = ({ code, reason }) =>
  ({
    'authorization.forbidden': text.mayNotChange,
    'task-gone': text.taskGone,
    'no-closed-status': text.noClosedStatus,
    'no-open-status': text.noOpenStatus,
  })[code] ?? reason;

/** With the habits of the country, such as the hours in 12 or 24, even if the texts are in another language. */
const locale = navigator.languages.find((tag) => tag.startsWith(language)) ?? language;
const { hourCycle } = new Intl.DateTimeFormat(navigator.language, { timeStyle: 'short' }).resolvedOptions();

/** An hour, with the day if it is not today. The month in letters does not depend on the country. */
export function when(time, timeStyle = 'medium') {
  const today = time >= startOfDay(Date.now());
  const options = { timeStyle, hourCycle, ...(!today && { dateStyle: 'medium' }) };
  return new Intl.DateTimeFormat(locale, options).format(time);
}

/** An hour, without the day. */
export const hourOf = (time) =>
  new Intl.DateTimeFormat(locale, { timeStyle: 'short', hourCycle }).format(time);

/** A day in a few words: today, yesterday or its date, with the year if it is another one. */
export function dayName(time) {
  const now = Date.now();
  const place = [0, -1].findIndex((days) => startOfDay(time) === startOfDay(now, days));
  if (place >= 0) return [text.today, text.yesterday][place];
  const year = new Date(time).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
  const options = { weekday: 'short', day: 'numeric', month: 'short', year };
  return new Intl.DateTimeFormat(locale, options).format(time);
}

const capital = (words) => words[0].toUpperCase() + words.slice(1);

/** Some days as who did not choose them reads it: a month, a day, or from one day to another. `to` is the next one. */
export function periodName(from, to) {
  const format = (options) => new Intl.DateTimeFormat(locale, options);
  if (from === startOfMonth(from) && to === startOfMonth(from, 1)) {
    return capital(format({ month: 'long', year: 'numeric' }).format(from));
  }
  if (to === startOfDay(from, 1)) return capital(format({ dateStyle: 'full' }).format(from));
  return format({ dateStyle: 'long' }).formatRange(from, to - 1);
}

/** A moment that still says the same another day. */
export const moment = (time) =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', hourCycle }).format(time);

/** The day and the month, in numbers. */
export const shortDay = (time) =>
  new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit' }).format(time);

/** One and another, in the language of the person. */
export const listed = (items) => new Intl.ListFormat(language, { type: 'conjunction' }).format(items);

/** Without a mouse it is a phone or a tablet. */
export const hasMouse = () => matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;

export const $ = (selector, root = document) => root.querySelector(selector);

/** Writes only what changed, to leave alone what the person is selecting or hearing. */
export function write(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

export function label(element, value) {
  if (element.title === value) return;
  element.title = value;
  element.setAttribute('aria-label', value);
}

/** The name of a task over its project, in the windows that are about it. */
export function showTask(element, { name, project, projectId }) {
  $('.name', element).textContent = name;
  $('.project span', element).textContent = project;
  $('.project i', element).dataset.tag = tagOf(projectId);
}

/** The chosen tab of the view that is on the screen, where the keyboard goes when what it was on leaves. */
export const tabNow = () =>
  $("#timer[data-view='tasks'] #task-tabs input:checked") ?? $('#tabs input:checked');

/**
 * Where a key leads: the arrows go up and down through the search and the buttons of a `column` of the lists, and
 * Enter in the search goes to the first one.
 */
export function placeAfter({ key, target }, search, lists, column) {
  const places = [search, ...lists.flatMap((list) => [...list.querySelectorAll(column)])];
  const step = { ArrowDown: 1, ArrowUp: -1, Enter: target === search && 1 }[key];
  return step ? places[places.indexOf(target) + step] : undefined;
}

/** The buttons of a list of captions and actions. The first one stands out. */
export function buttons(actions, after = () => {}) {
  return actions.map(([caption, action], index) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = caption;
    if (!index) element.className = 'primary';
    element.onclick = () => (action(), after());
    return element;
  });
}

/** Puts the fixed texts of the page in the language of the person. */
export function translate() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll('[data-text]'))
    element.textContent = text[element.dataset.text];
  for (const element of document.querySelectorAll('[data-label]'))
    label(element, text[element.dataset.label]);
  for (const element of document.querySelectorAll('[data-hint]')) {
    element.placeholder = text[element.dataset.hint];
    element.setAttribute('aria-label', element.placeholder);
  }
}
