//  Экран входа МЭШ: истёкшая сессия тихо редиректит журнальную страницу на «Вход».
//  Скрипт распознаёт это по тексту страницы (проверено реальным скриншотом err_fatal)
//  и сразу даёт понятную инструкцию, а не ждёт 60 секунд таймаута вслепую.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { loginPageDetected } = require('../school-skills.js');

test('реальный текст экрана входа распознаётся', () => {
  const login = [
    'МЭШ',
    'Цифровое образование в школах Москвы',
    'Вход',
    'Войти',
    'Как получить доступ?',
    'Уважаемые пользователи! В МЭШ доступен ИИ-репетитор...',
  ].join('\n');
  assert.ok(loginPageDetected(login));
});

test('журнальная страница экраном входа не считается', () => {
  const journal = 'Информатика 9-Г 1гр\nСоколова Анна\nОценить учебные умения\nПовторно оценить';
  assert.ok(!loginPageDetected(journal));
  // только «Войти» без второго признака — недостаточно (защита от ложных срабатываний)
  assert.ok(!loginPageDetected('Войти в раздел'));
  assert.ok(!loginPageDetected('Как получить доступ к журналу?'));
  assert.ok(!loginPageDetected(''));
  assert.ok(!loginPageDetected(null));
});
