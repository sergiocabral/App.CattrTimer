import { $, buttons, text, when, write } from './dom.js';
import { SECOND, clock } from './time.js';

/** The window over the others that belongs to the presence check: the countdown, the question and the news. */
export function presenceAlert({ presence, start, change }) {
  const dialog = $('#alert');

  function again(from) {
    for (const taskId of presence.stopped.tasks) start(taskId, from);
    presence.forgetStopped();
  }

  const kinds = {
    countdown: () => ({ title: text.areYouThere, actions: [[text.here, () => presence.sign()]] }),
    question: () => ({
      title: text.away,
      actions: [
        [text.stopAt(when(presence.question, 'short')), () => presence.answer(true)],
        [text.keep, () => presence.answer(false)],
      ],
    }),
    stopped: () => ({
      title: text.stoppedTitle,
      actions: [
        [text.startAgain, () => again()],
        [text.countSince(when(presence.stopped.at, 'short')), () => again(presence.stopped.at)],
        [text.close, () => presence.forgetStopped()],
      ],
    }),
  };

  dialog.oncancel = () => presence.forgetStopped();

  /** Shows what there is to say, and returns it in few words, for the title of the window. */
  return function show(running) {
    // They may be running again: started in another device, or because Cattr refused to stop them.
    if (presence.stopped?.tasks.every((taskId) => running.has(taskId))) presence.forgetStopped();
    const { countdown, question, stopped } = presence;
    const kind = countdown ? 'countdown' : question ? 'question' : stopped ? 'stopped' : '';
    const left = countdown ? clock(Math.max(0, (countdown - Date.now()) / SECOND)).slice(3) : '';
    // The key Esc closes the window, and the question still needs an answer.
    if (dialog.className !== kind || (kind && !dialog.open)) {
      dialog.className = kind;
      dialog.close();
      if (!kind) return '';
      const { title, actions } = kinds[kind]();
      $('h2', dialog).textContent = title;
      $('.actions', dialog).replaceChildren(...buttons(actions, change));
      dialog.showModal();
      // And not the first button: the window shows up by itself, and a key on its way elsewhere would answer it.
      $('h2', dialog).focus();
    }
    write($('#alert-time'), left);
    if (countdown) write($('p', dialog), text.countdown);
    else if (question) write($('p', dialog), text.question(when(question, 'short')));
    else if (stopped) write($('p', dialog), text.stopped(when(stopped.at, 'short')));
    const title = kind && $('h2', dialog).textContent;
    return left ? `${left} · ${title}` : title;
  };
}
