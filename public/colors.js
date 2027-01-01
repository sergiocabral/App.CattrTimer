const TAGS = 10;
/** The pairs that even who sees every color takes for the same one when they touch. */
const ALIKE = ['06', '08', '15', '17', '24', '26', '29', '38', '49', '57', '79'];
/** The gray one, too close to the color of what has no tag. */
const GRAY = '9';

const areAlike = (one, other) => ALIKE.includes([one, other].sort().join(''));

/** The color of a project, the same in every place where it shows up. */
export const tagOf = (id = 0) => String(id % TAGS);

/**
 * The colors of the pieces of a chart, in their order. Each one keeps its own, unless another piece has it or it looks
 * like the one beside it. With `rest`, a last piece without a tag closes the circle.
 */
export function paint(ids, rest = false) {
  const free = new Set(Array.from({ length: TAGS }, (_, index) => tagOf(index)));
  if (rest) free.delete(GRAY);
  const tags = [];
  for (const [index, id] of ids.entries()) {
    const closes = !rest && index === ids.length - 1;
    const beside = [tags.at(-1), closes ? tags[0] : undefined];
    const wanted = [tagOf(id), ...free].filter((tag) => free.has(tag));
    const tag = wanted.find((one) => !beside.some((other) => areAlike(one, other))) ?? wanted[0];
    free.delete(tag);
    tags.push(tag);
  }
  return tags;
}
