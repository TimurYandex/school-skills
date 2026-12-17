'use strict';

// Тесты экранирования и сборки селектора клика по ученику.
// studentLocator не требует настоящей страницы: достаточно stub'а locator(sel) -> sel.

const test = require('node:test');
const assert = require('node:assert/strict');

const { attrEsc, studentLocator } = require('../school-skills.js');

test('attrEsc: обычное имя не меняется', () => {
  assert.equal(attrEsc('Иванов Иван'), 'Иванов Иван');
});

test('attrEsc: кавычка и обратный слэш экранированы', () => {
  assert.equal(attrEsc("О'Брайен \\ Тест"), "О\\'Брайен \\\\ Тест");
  assert.equal(attrEsc('Смирнов "Малыш"'), 'Смирнов \\"Малыш\\"');
});

test('studentLocator: с id — привязка к строке таблицы, имя экранировано', () => {
  const fakePage = { locator: (sel) => sel };
  const sel = studentLocator(fakePage, { id: '123', name: "О'Брайен \\ Тест" });
  // tr:has(...) привязывает клик к строке таблицы независимо от того,
  // лежит ли span внутри маркера или рядом с ним (обе формы DOM в МЭШ возможны).
  assert.equal(sel, 'tr:has([data-test-id="studentCellInfoComments-123"]) span[title="О\\\'Брайен \\\\ Тест"]');
});

test('studentLocator: без id — фолбэк по title', () => {
  const fakePage = { locator: (sel) => sel };
  const sel = studentLocator(fakePage, { id: null, name: 'Иванов Иван' });
  assert.equal(sel, 'span[title="Иванов Иван"]');
});
