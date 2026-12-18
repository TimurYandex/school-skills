'use strict';

// Тесты CLI-фильтров: какие журналы и ученики считает совпавшими скрипт.

const test = require('node:test');
const assert = require('node:assert/strict');

const { matchJournals, matchStudents } = require('../school-skills.js');

const JOURNALS = [
  { id: '12964155', name: 'Информатика 9-Г 1гр' },
  { id: '12964156', name: 'Информатика 9-В 1гр' },
  { id: '777', name: 'Математика 5-А' },
];

test('matchJournals: числовой query — точный ID', () => {
  assert.deepEqual(matchJournals(JOURNALS, '12964155'), [JOURNALS[0]]);
  assert.deepEqual(matchJournals(JOURNALS, '1296415'), []); // не префикс — точное совпадение
});

test('matchJournals: подстрока имени регистронезависимо', () => {
  assert.deepEqual(matchJournals(JOURNALS, 'информатика 9-г'), [JOURNALS[0]]);
  assert.deepEqual(matchJournals(JOURNALS, 'ИНФОРМАТИКА'), JOURNALS.slice(0, 2));
});

test('matchJournals: нет совпадения — пустой массив', () => {
  assert.deepEqual(matchJournals(JOURNALS, 'английский'), []);
});

test('matchStudents: точное совпадение с нормализацией пробелов', () => {
  const students = [{ id: '1', name: 'Соколова Анна' }, { id: '2', name: 'Петров Иван' }];
  assert.deepEqual(matchStudents(students, '  Соколова   Анна  '), [students[0]]);
});

test('matchStudents: несовпадение — пустой массив', () => {
  const students = [{ id: '1', name: 'Соколова Анна' }];
  assert.deepEqual(matchStudents(students, 'Соколова'), []); // подстрока не считается
  assert.deepEqual(matchStudents(students, 'Иванов Пётр'), []);
});
