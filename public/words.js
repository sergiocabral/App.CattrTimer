/** How the search reads what a person types: without accents, and with capital letters as the others. */
export const plain = (words) => words.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The words of what the person typed, one by one. */
export const wordsOf = (typed) => plain(typed).split(/\s+/).filter(Boolean);

/** Whether a task has all the words, in its name or in the name of its project. */
export function hasWords(words, { name, project }) {
  const where = plain(`${name} ${project}`);
  return words.every((word) => where.includes(word));
}

/** Whether a person would take two names for the same one. */
export const sameName = (one, other) => wordsOf(one).join(' ') === wordsOf(other).join(' ');

/** The longest word, as it was typed: Cattr looks for one piece of text, and the app does the rest. */
export const longest = (typed) =>
  typed
    .trim()
    .split(/\s+/)
    .reduce((found, word) => (word.length > found.length ? word : found), '');
