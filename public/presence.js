import { BEEPS } from './beeper.js';
import { MINUTE, SECOND, toSecond } from './time.js';

/** From the first beep to the stop. The beeps themselves are in beeper.js. */
export const COUNTDOWN = 2 * MINUTE;

/** How long a window without sound waits for one that has it. */
const COURTESY = 3 * SECOND;
const PRECISION = 5 * SECOND;

/** How much of the line of the wait belongs to the countdown, whatever the minutes are, for it to be always seen. */
const SHARE = 1 / 4;

/**
 * Checks that the person is still there. Without a sign for some minutes, it beeps for two more and then stops the
 * tasks that this browser started. If nobody could have heard the beeps, because the computer was asleep or the app
 * was closed, it stops nothing and asks later. All the windows of the browser share the state, and one of them beeps.
 */
export class Presence {
  #store;
  #beeper;
  #tasks;
  #stop;
  #now;
  #me = Math.random().toString(36).slice(2);

  /**
   * `tasks` gives the running tasks to look after, each one with its `id` and since when it runs, in `startedAt`.
   * `stop` ends some of them, by their ids, at a given time.
   */
  constructor({ store, beeper, tasks, stop, now = Date.now }) {
    this.#store = store;
    this.#beeper = beeper;
    this.#tasks = tasks;
    this.#stop = stop;
    this.#now = now;
  }

  get settings() {
    return { on: true, minutes: 10, ...this.#store.get('presence') };
  }

  set settings(settings) {
    this.#see();
    this.#store.set('presence', settings);
  }

  /** When the tasks stop, during the countdown. */
  get countdown() {
    return this.#store.get('alarm') && this.#deadline();
  }

  /**
   * How long the person still has, for the line that shows it. `left` goes from 1, at a sign, to 0, when the tasks
   * stop, and its last quarter is the countdown. `beeps` tells how many warnings have gone. With nothing to look
   * after, there is nothing to show.
   */
  get wait() {
    if (!this.watched().length) return undefined;
    const left = this.#deadline() - this.#now();
    const quiet = this.settings.minutes * MINUTE;
    const share =
      left > COUNTDOWN ? SHARE + ((1 - SHARE) * (left - COUNTDOWN)) / quiet : (SHARE * left) / COUNTDOWN;
    const gone = (COUNTDOWN - left) / SECOND;
    return {
      left: Math.min(1, Math.max(0, share)),
      beeps: BEEPS.filter(({ at }) => gone >= at).length,
    };
  }

  /** When the tasks would have stopped, if the beeps had played. */
  get question() {
    return this.#store.get('question');
  }

  /** What stopped for lack of a sign. */
  get stopped() {
    return this.#store.get('stopped');
  }

  forgetStopped() {
    this.#store.set('stopped');
  }

  answer(stop) {
    if (stop) this.#stop(this.watched(this.question), this.question);
    this.#see();
    this.#store.set('question');
  }

  /** The person touched the app, or the browser says that they are using the computer. */
  sign() {
    if (this.watched().length && this.#now() > this.#deadline() + 2 * SECOND) this.#ask();
    const alarm = this.#store.get('alarm');
    if (alarm) this.#silence();
    // With few minutes, a coarse time would be seen in the line of the wait, which would not go back to the start.
    this.#see(alarm ? 0 : Math.min(PRECISION, (this.settings.minutes * MINUTE) / 120));
  }

  /** The browser noticed that the person left some time ago. */
  left(since) {
    if (since < this.#seen) this.#store.set('seen', since);
  }

  /** To be called about once a second, by every window. */
  tick() {
    const now = this.#now();
    const alarm = this.#store.get('alarm');
    if (alarm?.by !== this.#me) this.#beeper.cancel();
    if (this.question && !this.watched(this.question).length) this.#store.set('question');
    if (!this.watched().length) {
      if (alarm) this.#silence();
      // The wait begins when there is something to look after.
      this.#see(PRECISION);
      return;
    }
    // A question that waits does not stop the check: the person may be back, in other programs, and leave again.
    const deadline = this.#deadline();
    if (!alarm) {
      const first = deadline - COUNTDOWN + (this.#beeper.unlocked ? 0 : COURTESY);
      if (now > deadline) this.#ask();
      else if (now >= first) {
        this.#store.set('alarm', { from: now, by: this.#me });
        this.#beeper.start();
      }
    } else if (alarm.by === this.#me) {
      if (now >= deadline) this.#finish(deadline);
    } else if (now > deadline + PRECISION) this.#ask();
  }

  /** The window is closing. If another one is open, it starts the countdown again. */
  leave() {
    if (this.#store.get('alarm')?.by === this.#me) this.#silence();
  }

  /** The ids of the tasks to look after that were already running at some moment. */
  watched(at = Infinity) {
    const tasks = this.settings.on ? this.#tasks() : [];
    return tasks.filter(({ startedAt }) => startedAt < at).map(({ id }) => id);
  }

  get #seen() {
    return this.#store.get('seen');
  }

  #see(precision = 0) {
    const now = this.#now();
    if (!(Math.abs(now - this.#seen) < precision)) this.#store.set('seen', now);
  }

  #deadline() {
    const from =
      this.#store.get('alarm')?.from ?? (this.#seen ?? this.#now()) + this.settings.minutes * MINUTE;
    return from + COUNTDOWN;
  }

  #finish(deadline) {
    if (!this.#beeper.played(COUNTDOWN)) return this.#ask();
    const tasks = this.watched(deadline);
    this.#silence();
    this.#stop(tasks, deadline);
    this.#store.set('question');
    // Only now, or another window would see the news with the tasks still running.
    this.#store.set('stopped', { at: toSecond(deadline), tasks });
  }

  /** About the last absence. What started after it was not forgotten by anyone. */
  #ask() {
    const time = toSecond(this.#deadline());
    if (this.question !== time && this.watched(time).length) this.#store.set('question', time);
    this.#silence();
  }

  #silence() {
    this.#store.set('alarm');
    this.#beeper.cancel();
  }
}
