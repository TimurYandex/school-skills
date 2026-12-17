'use strict';

// Если страница умерла (вкладка закрылась, браузер упал), прогон должен остановиться
// сразу и ОДИН раз (fatal), а не получать по 'error' на каждого ученика.

const test = require('node:test');
const assert = require('node:assert/strict');

const { ensurePageAlive } = require('../school-skills.js');

test('закрытая страница — бросаем понятную ошибку', () => {
  const closed = { isClosed: () => true };
  assert.throws(() => ensurePageAlive(closed), /страница закрыта/);
});

test('живая страница — не бросаем', () => {
  const alive = { isClosed: () => false };
  assert.doesNotThrow(() => ensurePageAlive(alive));
});
