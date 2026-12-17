'use strict';

// Тесты единого списка вариантов ответа: порядок = порядок radio в группе панели
// (проверен на живой странице), размер группы и число групп считаются из него.

const test = require('node:test');
const assert = require('node:assert/strict');

const { OPTS, GROUP_SIZE, groupCount } = require('../school-skills.js');

test('OPTS — ровно список допустимых значений README, в этом порядке', () => {
  assert.deepEqual(OPTS, ['Почти никогда', 'Редко', 'Часто', 'Почти всегда', 'Затрудняюсь ответить']);
});

test('GROUP_SIZE = длина OPTS; groupCount считает группы по числу обёрток', () => {
  assert.equal(GROUP_SIZE, OPTS.length);
  assert.equal(groupCount(0), 0);
  assert.equal(groupCount(5), 1);
  assert.equal(groupCount(12), 2); // 12 обёрток при группе из 5 — две полные группы
});

test('индекс целевого ответа — позиция в OPTS', () => {
  assert.equal(OPTS.indexOf('Часто'), 2);
});
