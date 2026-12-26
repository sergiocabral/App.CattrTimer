import { $, buttons } from './dom.js';

/**
 * Shows the messages over the bottom bar. Each one has the `actions` as pairs of a caption and what it does. It may
 * be a `problem`, and have a `key`, which tells it from another one with the same words.
 */
export function showNotices(notices, after) {
  const place = $('#notices');
  const signature = JSON.stringify(notices);
  if (place.dataset.shown === signature) return;
  place.dataset.shown = signature;
  const focused = place.contains(document.activeElement);
  place.replaceChildren(
    ...notices.map(({ message, actions, problem }) => {
      const [notice, words, group] = ['section', 'p', 'div'].map((tag) => document.createElement(tag));
      words.textContent = message;
      group.className = 'actions';
      group.append(...buttons(actions, after));
      notice.classList.toggle('problem', Boolean(problem));
      notice.classList.toggle('short', message.length < 40);
      notice.append(words, group);
      return notice;
    }),
  );
  // The button that was pressed left with its message.
  if (focused) ($('button', place) ?? $('#tabs input:checked')).focus();
}
