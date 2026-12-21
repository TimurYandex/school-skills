//  Пустой журнал: чистое решение journalLoadOutcome — маркер ученика / загруженность
//  страницы. 'empty' = пустой класс (журнал завершён, идём дальше), 'broken' =
//  страница не загрузилась (должно быть громким fatal), 'ok' = обычный путь.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { journalLoadOutcome } = require('../school-skills.js');

test('маркер ученика есть — обычный путь, независимо от остальных признаков', () => {
  assert.strictEqual(journalLoadOutcome(true, true), 'ok');
  assert.strictEqual(journalLoadOutcome(true, false), 'ok'); // маркер важнее: он и есть таблица
});

test('маркера нет, но страница журнала загружена — пустой класс (не сбой)', () => {
  assert.strictEqual(journalLoadOutcome(false, true), 'empty');
});

test('ни маркера, ни страницы — настоящий сбой, глушить нельзя', () => {
  assert.strictEqual(journalLoadOutcome(false, false), 'broken');
});
