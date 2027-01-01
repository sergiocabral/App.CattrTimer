import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { languages, pick } from '../public/languages.js';

const folder = new URL('../public/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8');

test('every language has the same texts, with the same values', () => {
  const shape = (texts) =>
    Object.entries(texts)
      .map(([key, value]) => `${key}:${typeof value === 'function' ? value.length : 'text'}`)
      .sort();
  assert.deepEqual(shape(languages.pt), shape(languages.en));
});

test('the screens use texts that exist, and no text is left over', () => {
  const page = [...read('index.html').matchAll(/data-(?:text|label|hint)="(\w+)"/g)];
  const scripts = readdirSync(folder).filter((name) => name.endsWith('.js'));
  const isScreen = (name) => name === 'dom.js' || read(name).includes("from './dom.js'");
  const screens = scripts.filter(isScreen).map(read);
  const code = screens.flatMap((script) => [...script.matchAll(/\btext\.(\w+)/g)]);
  const used = new Set([...page, ...code].map(([, key]) => key));
  assert.deepEqual([...used].sort(), Object.keys(languages.en).sort());
});

test('the browser chooses the language', () => {
  assert.equal(pick(['pt-BR', 'en']), 'pt');
  assert.equal(pick(['fr-FR', 'pt-PT', 'en']), 'pt');
  assert.equal(pick(['en-GB', 'pt']), 'en');
  assert.equal(pick(['ja']), 'en');
});

test('one and many are written as the person speaks', () => {
  assert.equal(languages.en.running(0), 'Nothing running');
  assert.equal(languages.en.running(1), '1 task running');
  assert.equal(languages.pt.running(3), '3 tarefas rodando');
  assert.equal(languages.pt.clicks(1), '1 clique esperando');
});
