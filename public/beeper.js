import { SECOND } from './time.js';

/**
 * The sound of the app: one soft note, like the one of a message that arrives. Each warning plays it once more than
 * the one before, and never louder. `at` counts from the first warning, in seconds.
 */
export const BEEPS = [
  { at: 0, times: 1 },
  { at: 60, times: 2 },
  { at: 90, times: 3 },
  { at: 110, times: 4 },
];

/** A pure tone with a little of its octave, which begins softly and fades out by itself. */
export const NOTE = { frequency: 660, octave: 0.2, volume: 0.2, attack: 0.012, length: 0.5 };

/** From the beginning of a note to the beginning of the next one of the same warning, in seconds. */
export const GAP = 0.26;

/** Between two warnings, when the person asks to hear them all, in seconds. */
const PAUSE = 0.55;

/** How long a warning sounds, in seconds. */
export const lasts = ({ times }) => (times - 1) * GAP + NOTE.length;

/**
 * Puts the notes in the clock of the sound card, which a busy or hidden page does not delay. Returns each `tone` with
 * the moment it begins, in `from`.
 */
export function schedule(context, start, beeps = BEEPS) {
  const { frequency, octave, volume, attack, length } = NOTE;
  const periodicWave = new PeriodicWave(context, { real: [0, 0, 0], imag: [0, 1, octave] });
  return beeps.flatMap(({ at, times }) =>
    Array.from({ length: times }, (_, index) => {
      const from = start + at + index * GAP;
      const tone = new OscillatorNode(context, { type: 'custom', periodicWave, frequency });
      const level = new GainNode(context, { gain: 0 });
      level.gain.setValueAtTime(0, from);
      level.gain.linearRampToValueAtTime(volume, from + attack);
      // It fades as a bell does, and the last step to silence is too small to be heard.
      level.gain.exponentialRampToValueAtTime(volume / 100, from + length - 0.02);
      level.gain.linearRampToValueAtTime(0, from + length);
      tone.connect(level).connect(context.destination);
      tone.start(from);
      tone.stop(from + length);
      return { tone, from };
    }),
  );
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
    this.#hush(); // The person may be hearing the warnings, from the settings.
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

  /** The four warnings in a row, for the person to know them. Asked again, they begin again. */
  async test() {
    const trial = (this.#trial = Symbol('trial'));
    await this.unlock();
    if (this.#start !== undefined) return;
    this.#hush();
    await this.#context.resume();
    if (trial !== this.#trial) return;
    let at = 0;
    const beeps = BEEPS.map((beep) => {
      const next = { ...beep, at };
      at += lasts(beep) + PAUSE;
      return next;
    });
    const tones = (this.#tones = schedule(this.#context, this.#context.currentTime + 0.1, beeps));
    tones.at(-1).tone.onended = () => {
      if (this.#tones === tones) this.#tones = [];
      this.#rest();
    };
  }

  /** What has not begun does not play. A note that is sounding fades out by itself: cut short, it would click. */
  #hush() {
    const now = this.#context.currentTime;
    let last;
    for (const { tone, from } of this.#tones) {
      tone.onended = null;
      if (from > now) tone.stop();
      else if (from + NOTE.length > now) last = tone;
    }
    this.#tones = [];
    if (last) last.onended = () => this.#rest();
    else this.#rest();
  }

  /** An open sound channel keeps the computer awake. */
  #rest() {
    if (this.#start === undefined && !this.#tones.length) this.#context.suspend();
  }
}
