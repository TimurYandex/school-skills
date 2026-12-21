//  Формат машинного списка журналов для GUI (--list-journals): ровно JSON-массив
//  объектов {id, name} — ничего лишнего, пустой список — допустим.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { formatJournalsJson } = require('../school-skills.js');

test('список журналов сериализуется в JSON-массив только с полями id и name', () => {
  const list = [{ id: '123', name: 'Информатика 9-А 1гр' }];
  assert.strictEqual(formatJournalsJson(list), JSON.stringify([{ id: '123', name: 'Информатика 9-А 1гр' }]));
  // посторонние поля (например, добавленные collectJournals в будущем) не просачиваются
  const extra = [{ id: '7', name: 'Химия 8-А', dom: 'html', n: 1 }];
  assert.strictEqual(formatJournalsJson(extra), JSON.stringify([{ id: '7', name: 'Химия 8-А' }]));
});

test('пустой список — это []', () => {
  assert.strictEqual(formatJournalsJson([]), '[]');
});
