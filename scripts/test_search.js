#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const messages = [];
const context = {
  console,
  Uint8Array,
  Set,
  Map,
  Math,
  Number,
  String,
  Object,
  Array,
  Infinity,
  globalThis: null,
  self: null
};
context.globalThis = context;
context.self = { postMessage: message => messages.push(message), onmessage: null };
let sandbox;
context.importScripts = file => {
  const target = path.join(root, file.replace(/^\.\//, ''));
  vm.runInContext(fs.readFileSync(target, 'utf8'), sandbox, { filename: target });
};
sandbox = vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, 'search-worker.js'), 'utf8'), sandbox, {
  filename: 'search-worker.js'
});

function search(query) {
  messages.length = 0;
  sandbox.self.onmessage({
    data: {
      type: 'search',
      id: 1,
      filters: {
        q: query,
        min: 0,
        max: 1_000_000_000,
        types: [],
        collection: '',
        sort: 'relevance',
        favoritesOnly: false,
        withWeight: false,
        favorites: []
      }
    }
  });
  const result = messages.find(message => message.type === 'searchResult');
  if (!result) throw new Error(`Нет ответа поиска для запроса: ${query}`);
  return result;
}

const cases = [
  { query: 'шкав', expected: 'шкаф' },
  { query: 'шакф', expected: 'шкаф' },
  { query: 'комот', expected: 'комод' },
  { query: 'камод', expected: 'комод' },
  { query: 'irfa', expected: 'шкаф' },
  { query: 'кравать', expected: 'кровать' },
  { query: 'стелаж', expected: 'стеллаж' }
];

for (const test of cases) {
  const result = search(test.query);
  if (!result.indices.length) {
    throw new Error(`Запрос «${test.query}» не вернул результатов`);
  }
  const firstName = String(sandbox.CATALOG_DATA[result.indices[0]][1]).toLowerCase();
  if (!firstName.includes(test.expected)) {
    throw new Error(`Запрос «${test.query}»: первый результат «${firstName}» не содержит «${test.expected}»`);
  }
  console.log(`✓ ${test.query} → ${result.indices.length} результатов; первый: ${firstName}`);
}

console.log('Все проверки поиска пройдены.');
