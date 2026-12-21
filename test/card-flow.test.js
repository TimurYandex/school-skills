//  Карточка ученика: чистое решение по стадиям cardRetryDecision.
//  Механика бага: кнопка «Оценить/Повторно» рисуется только после серверного
//  запроса статуса и на медленных машинах не успевала за жёсткие 8 с («окно
//  видно, а скрипт ждёт таймаут»). Теперь: переклик имени (карточка схлопнулась),
//  полный ре-цикл (перезапуск серверного запроса), и только потом no_button.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { cardRetryDecision } = require('../school-skills.js');

test('кнопка найдена — идём дальше при любых других флагах', () => {
  assert.strictEqual(cardRetryDecision({ cardSeen: true, buttonFound: true, clickRetried: false, recycled: false }), 'proceed');
  assert.strictEqual(cardRetryDecision({ cardSeen: false, buttonFound: true, clickRetried: true, recycled: true }), 'proceed');
});

test('карточка не открылась — сначала один переклик имени, повторять нельзя', () => {
  assert.strictEqual(cardRetryDecision({ cardSeen: false, buttonFound: false, clickRetried: false, recycled: false }), 'reclick');
  assert.strictEqual(cardRetryDecision({ cardSeen: false, buttonFound: false, clickRetried: true, recycled: false }), 'no_card');
});

test('карточка открыта, кнопки нет — один полный ре-цикл, затем no_button', () => {
  assert.strictEqual(cardRetryDecision({ cardSeen: true, buttonFound: false, clickRetried: false, recycled: false }), 'recycle');
  assert.strictEqual(cardRetryDecision({ cardSeen: true, buttonFound: false, clickRetried: true, recycled: false }), 'recycle');
  assert.strictEqual(cardRetryDecision({ cardSeen: true, buttonFound: false, clickRetried: true, recycled: true }), 'no_button');
});

test('цикл конечен: сколько ни повторяй проигравшие ветки, итог — терминальный исход', () => {
  // имитируем худший путь: ничего не открывается и не находится
  let st = { cardSeen: false, buttonFound: false, clickRetried: false, recycled: false };
  const seen = [];
  for (let i = 0; i < 10; i++) {
    const step = cardRetryDecision(st);
    seen.push(step);
    if (step === 'no_card' || step === 'no_button') break;
    if (step === 'reclick') st = { ...st, clickRetried: true };
    if (step === 'recycle') st = { ...st, recycled: true };
  }
  assert.deepEqual(seen, ['reclick', 'no_card']);
});
