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
      title: text.stoppedTitle(presence.stopped.tasks.length),
      actions: [
        [text.startOver, () => again()],
        [text.resume, () => again(presence.stopped.at)],
        [text.leaveStopped, () => presence.forgetStopped()],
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
    // The check only looks after the tasks of this browser, and the person has to know that others are running.
    const others = [...running.values()].filter(({ own }) => !own).length;
    const more = others ? ` ${text.goOn(others)}` : '';
    if (countdown) write($('p', dialog), text.countdown(presence.watched().length));
    else if (question) {
      const { length } = presence.watched(question);
      write($('p', dialog), text.question(length, when(question, 'short')) + more);
    } else if (stopped) {
      const at = when(stopped.at, 'short');
      write($('p', dialog), `${text.stopped(stopped.tasks.length, at)} ${text.stoppedChoice(at)}${more}`);
    }
    const title = kind && $('h2', dialog).textContent;
    return left ? `${left} · ${title}` : title;
  };
}
