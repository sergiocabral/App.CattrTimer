/** What this browser remembers. All the windows of the app share it. */
export class Store {
  #storage;
  #prefix;

  constructor(storage, prefix) {
    this.#storage = storage;
    this.#prefix = `${prefix}:`;
  }

  get(key) {
    return JSON.parse(this.#storage.getItem(this.#prefix + key)) ?? undefined;
  }

  /** Without a value, forgets the key. */
  set(key, value) {
    if (value === undefined) this.#storage.removeItem(this.#prefix + key);
    else this.#storage.setItem(this.#prefix + key, JSON.stringify(value));
  }

  /** The entries of a list, in order. One key per item lets two windows change the list at the same time. */
  list(name) {
    const prefix = `${this.#prefix}${name}.`;
    return Array.from({ length: this.#storage.length }, (_, index) => this.#storage.key(index))
      .filter((key) => key?.startsWith(prefix))
      .sort()
      .map((key) => [key.slice(this.#prefix.length), JSON.parse(this.#storage.getItem(key))])
      .filter(([, value]) => value !== null);
  }

  add(name, value) {
    const order = String(Date.now()).padStart(15, '0') + String(added++ % 1e6).padStart(6, '0');
    this.set(`${name}.${order}${Math.random().toString(36).slice(2, 6)}`, value);
  }
}

let added = 0;
