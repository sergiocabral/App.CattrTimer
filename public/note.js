import { readable } from './description.js';
import { $, refusal, showTask, text } from './dom.js';

/**
 * The window that writes what was done in a task: each line goes to the end of its description, with the day. `done`
 * receives the task and what takes the note out.
 */
export function noteForm({ tracker, done }) {
  const dialog = $('#note');
  const form = $('form', dialog);
  const { words } = form.elements;
  const [noted, error, save] = ['#noted', '.error', '.primary'].map((part) => $(part, dialog));
  /** What is being written for each task, for its window to have it when it opens again. */
  const drafts = new Map();
  let task;
  /** The answer to a try did not come, and the note may be in Cattr. */
  let again = false;
  let shift = false;

  const explain = (failure, otherwise) => (failure.kind === 'refused' ? refusal(failure) : otherwise);

  async function open(asked) {
    task = asked;
    again = false;
    error.textContent = '';
    noted.textContent = text.loading;
    words.value = drafts.get(task.id) ?? '';
    showTask($('.about', dialog), task);
    dialog.showModal();
    words.focus();
    let now;
    try {
      const { description } = await tracker.describe(asked.id);
      now = readable(description) || text.notNoted;
    } catch (failure) {
      now = explain(failure, text.noAnswer);
    }
    if (task !== asked) return;
    noted.textContent = now;
    noted.scrollTop = noted.scrollHeight; // The last notes are at the end.
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    if (!words.value.trim()) return words.focus();
    const mine = task;
    save.disabled = words.readOnly = true;
    error.textContent = '';
    try {
      const undo = await tracker.note(mine, words.value, again);
      drafts.delete(mine.id);
      if (task === mine) {
        words.value = '';
        dialog.close();
      }
      done(mine, undo);
    } catch (failure) {
      again ||= failure.kind !== 'refused';
      error.textContent = explain(failure, text.notSaved);
    } finally {
      save.disabled = words.readOnly = false;
    }
  };

  const send = (event) => {
    event.preventDefault();
    form.requestSubmit();
  };
  words.onkeydown = (event) => {
    shift = event.shiftKey;
    if (event.key === 'Enter' && !shift && !event.isComposing) send(event);
  };
  // The keyboard of a phone may not say which key it was, only that a line begins.
  words.addEventListener('beforeinput', (event) => {
    if (/^insert(LineBreak|Paragraph)$/.test(event.inputType) && !shift) send(event);
  });

  $('.close', dialog).onclick = () => dialog.close();
  words.oninput = () => drafts.set(task.id, words.value);

  return { open };
}
