import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNotes, inFormatOf, isRich, notesBetween, readable, removeNotes } from '../public/description.js';

test('what the panel writes is read as text', () => {
  const html = [
    '<h2>New server</h2>',
    '<p>Move <strong>everything</strong> &amp; turn the old one off.</p>',
    '<p><br></p>',
    '<ul><li>Containers</li><li class="ql-indent-1">The <em>small</em> ones</li><li>1 &lt; 2&nbsp;&#8364;&#x41;</li></ul>',
    '<ol><li>First</li><li>Second</li></ol>',
    '<p>See <a href="https://example.org/a?b=1&amp;c=2" rel="noopener" target="_blank">the guide</a>',
    ' and <a href="https://example.org/">https://example.org/</a><br>Bye</p>',
    '<pre class="ql-syntax" spellcheck="false">one\n  two\n</pre>',
  ].join('');
  const text = [
    'New server',
    'Move everything & turn the old one off.',
    '',
    '- Containers',
    '  - The small ones',
    '- 1 < 2 €A',
    '1. First',
    '2. Second',
    'See the guide (https://example.org/a?b=1&c=2) and https://example.org/',
    'Bye',
    'one',
    '  two',
  ].join('\n');
  assert.equal(readable(html), text);
});

test('plain text stays as it is, even if it looks a little like the panel', () => {
  for (const text of ['', 'One line', 'a < b and <b>c</b>', 'One\n\n- two\n- <p>three</p>', '&amp; stays']) {
    assert.equal(readable(text), text);
  }
  assert.equal(readable('  One \r\ntwo\t\n\n'), 'One\ntwo');
  assert.equal(readable('<p><br></p>'), '');
  assert.equal(readable('<p>&bogus; &#9999999; <'), '&bogus; &#9999999; <');
});

test('a note goes to the end, with the day, in the format that is there', () => {
  const add = (description, words = 'Creating the containers') =>
    addNotes(description, words, '2027-01-31').description;
  const item = '2027-01-31: Creating the containers';
  assert.equal(add(''), `- ${item}`);
  assert.equal(add('<p><br></p>'), `- ${item}`, 'the panel leaves this when all is erased');
  assert.equal(add('Move the server.\n'), `Move the server.\n- ${item}`);
  assert.equal(add('<p>Move the server.</p>'), `<p>Move the server.</p><ul><li>${item}</li></ul>`);
  const list = '<p>Done:</p><ul><li>2027-01-30: Backup</li></ul>';
  assert.equal(add(list), `<p>Done:</p><ul><li>2027-01-30: Backup</li><li>${item}</li></ul>`);
  assert.equal(
    add('', ' - One <b>\n\n* Two & three '),
    '- 2027-01-31: One <b>\n- 2027-01-31: Two & three',
    'each line is an item, and it may be one already',
  );
  assert.equal(
    add('<p>A</p>', 'One <b>\nTwo & three'),
    '<p>A</p><ul><li>2027-01-31: One &lt;b&gt;</li><li>2027-01-31: Two &amp; three</li></ul>',
  );
  assert.equal(readable(add('<p>A</p>', 'One <b> & &lt;')), 'A\n- 2027-01-31: One <b> & &lt;');
});

test('undoing a note leaves the rest as it is now', () => {
  for (const before of ['Move the server.', '<p>Move</p>', '<p>Move</p><ul><li>Backup</li></ul>']) {
    const { description, added } = addNotes(before, 'One\nTwo', '2027-01-31');
    assert.equal(removeNotes(description, added), before);
    const both = addNotes(description, 'One more', '2027-01-31').description;
    assert.equal(removeNotes(both, added), addNotes(before, 'One more', '2027-01-31').description);
    assert.equal(removeNotes(before, added), before, 'it is not there anymore');
  }
  const { description, added } = addNotes('', 'Backup', '2027-01-31');
  assert.equal(removeNotes(description, added), '<p><br></p>', 'Cattr refuses an empty description');
  // The start of another note is not the note.
  const other = addNotes(description, 'Backup of the photos', '2027-01-31').description;
  assert.equal(removeNotes(other, added), '- 2027-01-31: Backup of the photos');
});

test('a change in the text keeps the format of the panel, without what a text does not show', () => {
  const html =
    '<p>Move the <strong>server</strong>.</p><ul><li>One</li><li>Two</li></ul><p><br></p><p>End</p>';
  const text = `${readable(html)}\n* <Three>\n- Four`;
  assert.equal(
    inFormatOf(html, text),
    '<p>Move the server.</p><ul><li>One</li><li>Two</li></ul><p><br></p><p>End</p><ul><li>&lt;Three&gt;</li><li>Four</li></ul>',
  );
  assert.equal(inFormatOf('Plain', text), text);
  assert.deepEqual(
    [html, '<p>A</p><ul><li>B</li></ul>', '<p>A <a href="b">b</a></p>', '<h1>A</h1>', 'A <b>'].map(isRich),
    [true, false, true, true, false],
  );
});

test('a period leaves out the notes of the other days', () => {
  const text = [
    'Move the server.',
    '- 2026-12-31: Backup',
    '- 2027-01-01: Containers',
    '- without a day',
    '- 2027-01-31: The end',
    '2026-12-01: this one is not a note',
    '- 2027-02-01: Late',
  ].join('\n');
  assert.deepEqual(notesBetween(text, '2027-01-01', '2027-01-31').split('\n'), [
    'Move the server.',
    '- 2027-01-01: Containers',
    '- without a day',
    '- 2027-01-31: The end',
    '2026-12-01: this one is not a note',
  ]);
  assert.equal(notesBetween('- 2026-12-31: Backup', '2027-01-01', '2027-01-31'), '');
});
