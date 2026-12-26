import { MINUTE } from './time.js';

/** Whether someone is using the computer, in any program. Chrome and Edge tell it with permission. */
export class ComputerUse {
  active = false;
  /** `granted`, `denied`, `prompt`, or nothing in the other browsers and on pages without https. */
  state;

  #left;
  #detector;

  /** `left` hears since when nobody uses the computer. */
  constructor(left) {
    this.#left = left;
  }

  /** Follows the permission, which may also change in another window or in the browser itself. */
  async start(change) {
    if (!('IdleDetector' in globalThis)) return;
    const permission = await navigator.permissions.query({ name: 'idle-detection' });
    const follow = async () => {
      this.state = permission.state;
      if (this.state === 'granted') await this.#watch();
      else this.#forget();
      change();
    };
    permission.onchange = follow;
    await follow();
  }

  /** Only works inside a click. */
  ask() {
    return IdleDetector.requestPermission();
  }

  async #watch() {
    if (this.#detector) return;
    const detector = (this.#detector = new IdleDetector());
    detector.addEventListener('change', () => {
      if (detector !== this.#detector) return;
      const locked = detector.screenState === 'locked';
      const active = detector.userState === 'active' && !locked;
      if (this.active && !active) this.#left(Date.now() - (locked ? 0 : MINUTE));
      this.active = active;
    });
    await detector.start({ threshold: MINUTE }).catch(() => this.#forget());
  }

  #forget() {
    this.active = false;
    this.#detector = undefined;
  }
}
