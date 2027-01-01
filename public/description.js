/**
 * The description of a task. This app writes plain text, and the editor of the Cattr panel writes HTML. The person
 * reads both as text here, and what goes back to Cattr has the format that was there.
 */

/** What the editor of the panel leaves when all is erased. Cattr does not take a description without anything. */
const NOTHING = '<p><br></p>';
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' };
/** A tag with its attributes, or the text until the next one. */
const PIECES = /<(\/?)([a-z][a-z\d]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|[^<]+|</gi;
const BLOCK = /^(p|h[1-6]|ul|ol|li|blockquote|pre|div)$/;

const isHtml = (description) => /^\s*<(p|h[1-6]|ul|ol|blockquote|pre|div)[\s>]/i.test(description);

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const unescape = (text) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (all, decimal, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = decimal ? Number(decimal) : parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** Each block is a line, the items of a list have a dash or their number, and a link shows its address. */
function toText(html) {
  const lists = [];
  let text = '';
  let link;
  const lines = html.replace(/<(p|h[1-6]|li|blockquote|div)([^<>]*)><br\s*\/?><\/\1>/gi, '<$1$2></$1>');
  for (const [piece, closes, tag, attributes] of lines.matchAll(PIECES)) {
    const name = tag?.toLowerCase();
    if (!name) text += unescape(piece);
    else if (name === 'br') text += '\n';
    else if (name === 'a' && !closes) {
      link = { start: text.length, address: unescape(attributes.match(/\bhref="([^"]*)"/i)?.[1] ?? '') };
    } else if (name === 'a' && link) {
      if (!link.address.includes(text.slice(link.start))) text += ` (${link.address})`;
      link = undefined;
    } else if (BLOCK.test(name)) {
      if (name === 'ul' || name === 'ol') closes ? lists.pop() : lists.push({ name, items: 0 });
      else if (closes) text += '\n';
      if (closes) continue;
      if (text && !text.endsWith('\n')) text += '\n';
      if (name !== 'li') continue;
      const list = lists.at(-1) ?? {};
      const depth = Number(attributes.match(/\bql-indent-(\d)/)?.[1] ?? Math.max(0, lists.length - 1));
      text += `${'  '.repeat(depth)}${list.name === 'ol' ? `${++list.items}.` : '-'} `;
    }
  }
  return text;
}

/** A description as the person reads it. */
export function readable(description) {
  const text = isHtml(description) ? toText(description) : description;
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n]+$/gm, '')
    .trim();
}

/** Whether the panel gave it something that plain text does not have, such as bold or a link. */
export const isRich = (description) =>
  isHtml(description) && /<(?!\/?(p|br|ul|ol|li|div)\b)[a-z/]/i.test(description);

/** A text that the person changed, in the format of the description that was there. */
export function inFormatOf(description, text) {
  if (!isHtml(description)) return text;
  const lines = text.split('\n').map((line) => {
    const [, item] = line.match(/^\s*[-*•]\s+(.*)$/) ?? [];
    return item === undefined ? `<p>${escape(line.trim()) || '<br>'}</p>` : `<li>${escape(item)}</li>`;
  });
  return lines.join('').replace(/(<li>.*?<\/li>)+/g, '<ul>$&</ul>');
}

/**
 * Puts notes at the end of a description, each line of `words` as an item with its `day`, such as
 * `- 2027-01-31: Creating the containers`. Returns the description and what was `added` to it.
 */
export function addNotes(description, words, day) {
  const notes = words
    .split('\n')
    .map((line) => line.trim().replace(/^[-*•]\s+/, ''))
    .filter(Boolean)
    .map((line) => `${day}: ${line}`);
  const before = description.trim();
  if (!isHtml(before) || !readable(before)) {
    const added = notes.map((note) => `- ${note}`).join('\n');
    return { description: readable(before) ? `${before}\n${added}` : added, added };
  }
  const added = notes.map((note) => `<li>${escape(note)}</li>`).join('');
  const open = before.endsWith('</ul>') ? before.slice(0, -5) : `${before}<ul>`;
  return { description: `${open}${added}</ul>`, added };
}

/** A description without what `addNotes` added, wherever it is now, or nothing if it is not there anymore. */
function without(description, added) {
  if (isHtml(description)) {
    const at = description.lastIndexOf(added);
    if (at < 0) return undefined;
    return `${description.slice(0, at)}${description.slice(at + added.length)}`.replace('<ul></ul>', '');
  }
  const [lines, notes] = [description, added].map((text) => text.split('\n'));
  const at = lines.findLastIndex((_, index) => notes.every((note, place) => lines[index + place] === note));
  return at < 0 ? undefined : lines.toSpliced(at, notes.length).join('\n').trim();
}

export const hasNotes = (description, added) => without(description, added) !== undefined;

/** Takes out what `addNotes` added. The rest stays as it is. */
export function removeNotes(description, added) {
  const rest = without(description, added) ?? description;
  return readable(rest) ? rest : NOTHING;
}

/** A readable description with the notes of some days only, both included. What has no day always stays. */
export function notesBetween(text, first, last) {
  const isOther = (line) => {
    const [, day] = line.match(/^\s*[-*•] (\d{4}-\d\d-\d\d): /) ?? [];
    return day !== undefined && (day < first || day > last);
  };
  const lines = text.split('\n').filter((line) => !isOther(line));
  return lines.join('\n').trim();
}
