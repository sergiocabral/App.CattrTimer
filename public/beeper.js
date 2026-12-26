import { SECOND } from './time.js';

/** Each beep is higher, louder and longer than the one before. `at` counts from the first one, in seconds. */
export const BEEPS = [
  { at: 0, frequency: 440, volume: 0.12, length: 0.4 },
  { at: 60, frequency: 660, volume: 0.3, length: 0.6 },
  { at: 90, frequency: 880, volume: 0.6, length: 0.8 },
  { at: 110, frequency: 1320, volume: 1, length: 1.6 },
];

/** Puts the beeps in the clock of the sound card, which a busy or hidden page does not delay. */
export function schedule(context, start, beeps = BEEPS) {
  return beeps.map(({ at, frequency, volume, length }) => {
    const from = start + at;
    const tone = new OscillatorNode(context, { type: 'triangle', frequency });
    const level = new GainNode(context, { gain: 0 });
    level.gain.setValueAtTime(0, from);
    level.gain.linearRampToValueAtTime(volume, from + 0.02);
    level.gain.setValueAtTime(volume, from + length - 0.05);
    level.gain.linearRampToValueAtTime(0, from + length);
    tone.connect(level).connect(context.destination);
    tone.start(from);
    tone.stop(from + length);
    return tone;
  });
}

/** The synthesizer of the browser. It only sounds after the first click or key in the page. */
export class Beeper {
  unlocked = false;

  #context;
  #asked;
  #tones = [];
  #start;
  #turn = 0;
  #trial;

  /** The person has clicked and it still does not sound: this computer has nowhere to play it. */
  get mute() {
    return !this.unlocked && Date.now() - this.#asked > 3 * SECOND;
  }

  async unlock() {
    if (this.unlocked) return;
    if (navigator.userActivation?.hasBeenActive) this.#asked ??= Date.now();
    this.#context ??= new AudioContext();
    await this.#context.resume();
    this.unlocked = true;
    this.#rest();
  }

  async start() {
    this.cancel();
    if (!this.#context) return;
    const turn = this.#turn;
    await this.#context.resume();
    if (turn !== this.#turn) return;
    this.#start = this.#context.currentTime;
    this.#tones = schedule(this.#context, this.#start + 0.1);
  }

  /** Whether the sound ran without interruption for this long, which does not happen if the computer sleeps. */
  played(time) {
    if (this.#start === undefined || this.#context.state !== 'running') return false;
    return this.#context.currentTime - this.#start >= time / SECOND - 5;
  }

  cancel() {
    this.#turn += 1;
    if (this.#start === undefined) return;
    this.#start = undefined;
    this.#hush();
  }

  /** The four beeps in a row, for the person to know them. Asked again, they begin again. */
  async test() {
    const trial = (this.#trial = Symbol('trial'));
    await this.unlock();
    if (this.#start !== undefined) return;
    this.#hush();
    await this.#context.resume();
    if (trial !== this.#trial) return;
    const beeps = BEEPS.map((beep, index) => ({ ...beep, at: index * 1.2 }));
    this.#tones = schedule(this.#context, this.#context.currentTime + 0.1, beeps);
    this.#tones.at(-1).onended = () => this.#rest();
  }

  #hush() {
    for (const tone of this.#tones) {
      tone.onended = null;
      tone.stop();
    }
    this.#tones = [];
    this.#rest();
  }

  /** An open sound channel keeps the computer awake. */
  #rest() {
    if (this.#start === undefined) this.#context.suspend();
  }
}
