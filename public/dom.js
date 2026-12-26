import { languages, pick } from './languages.js';

export const language = pick(navigator.languages);
export const text = languages[language];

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

export function button(caption, action, className = '') {
  const element = document.createElement('button');
  Object.assign(element, { type: 'button', textContent: caption, className, onclick: action });
  return element;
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
