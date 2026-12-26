import { MINUTE } from './time.js';

/** Whether someone is using the computer, in any program. Chrome and Edge tell it with permission. */
export class ComputerUse {
  active = false;

  #left;

  /** `left` hears since when nobody uses the computer. */
  constructor(left) {
    this.#left = left;
  }

  /** `granted`, `denied`, `prompt`, or nothing in the other browsers and on pages without https. */
  async permission() {
    if (!('IdleDetector' in globalThis)) return undefined;
    return (await navigator.permissions.query({ name: 'idle-detection' })).state;
  }

  /** Only works inside a click. */
  async ask() {
    if ((await IdleDetector.requestPermission()) === 'granted') await this.watch();
  }

  async watch() {
    const detector = new IdleDetector();
    detector.addEventListener('change', () => {
      const locked = detector.screenState === 'locked';
      const active = detector.userState === 'active' && !locked;
      if (this.active && !active) this.#left(Date.now() - (locked ? 0 : MINUTE));
      this.active = active;
    });
    await detector.start({ threshold: MINUTE });
  }
}
