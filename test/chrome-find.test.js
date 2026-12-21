//  Поиск Chrome: приоритеты чистовой функции findChrome и разбор вывода reg query.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseRegQueryValue, findChrome } = require('../school-skills.js');

const HKLM = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe';
const HKCU = 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe';

test('parseRegQueryValue: значение берётся из строки после REG_SZ', () => {
  const out = [
    '',
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    '    chrome.exe    REG_SZ    C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '',
  ].join('\r\n');
  assert.strictEqual(parseRegQueryValue(out), 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
});

test('parseRegQueryValue: пустой вывод / нет REG_SZ — null', () => {
  assert.strictEqual(parseRegQueryValue(''), null);
  assert.strictEqual(parseRegQueryValue(undefined), null);
  assert.strictEqual(parseRegQueryValue('ERROR: Система не может найти запрошенный ключ реестра.'), null);
});

// Инжектируемое окружение-стенд: стандартные переменные Windows.
function mkEnv(env) {
  return Object.assign({
    ProgramW6432: 'C:\\Program Files',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\any\\AppData\\Local',
  }, env || {});
}

test('chromePath из конфига — абсолютный приоритет (важнее реестра и стандартных путей)', () => {
  const exotic = 'D:\\Portable\\Chrome\\chrome.exe';
  const got = findChrome({
    chromePath: exotic,
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === exotic || p === 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    regQuery: () => '...\n    chrome.exe    REG_SZ    C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  });
  assert.strictEqual(got, exotic);
});

test('указанный chromePath, которого нет на диске — не ловушка: поиск продолжается', () => {
  const std = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const got = findChrome({
    chromePath: 'D:\\Опечатка\\chrome.exe',
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === std,
    regQuery: () => '',
  });
  assert.strictEqual(got, std);
});

test('реестр важнее стандартных каталогов; HKLM раньше HKCU', () => {
  const inProfile = 'C:\\Users\\any\\AppData\\Local\\Chrome\\chrome.exe';
  const std = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const got = findChrome({
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === inProfile || p === std,
    regQuery: (hive) => (hive === HKCU
      ? '...\n    chrome.exe    REG_SZ    ' + inProfile
      : hive === HKLM ? 'ERROR' : ''),
  });
  assert.strictEqual(got, inProfile); // нашли в HKCU — стандартные пути не нужны
  const got2 = findChrome({
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === inProfile || p === std,
    regQuery: (hive) => (hive === HKLM
      ? '...\n    chrome.exe    REG_SZ    ' + inProfile : 'ERROR'),
  });
  assert.strictEqual(got2, inProfile);
});

test('реестр может указать несуществующий путь — пропускаем и идём дальше', () => {
  const x86 = 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe';
  const got = findChrome({
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === x86,
    regQuery: () => '...\n    chrome.exe    REG_SZ    C:\\Удалено\\chrome.exe',
  });
  assert.strictEqual(got, x86); // скобки и пробелы в Program Files (x86) — корректно
});

test('установка в профиль пользователя (%LOCALAPPDATA%) находится', () => {
  const la = 'C:\\Users\\any\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  const got = findChrome({
    platform: 'win32',
    env: mkEnv(),
    exists: (p) => p === la,
    regQuery: () => 'ERROR',
  });
  assert.strictEqual(got, la);
});

test('ничего нет — null (дальше будет понятная ошибка с кодом 2)', () => {
  const got = findChrome({
    platform: 'win32',
    env: mkEnv(),
    exists: () => false,
    regQuery: () => 'ERROR',
  });
  assert.strictEqual(got, null);
});

test('macOS/Linux — короткие стандартные кандидаты', () => {
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.strictEqual(findChrome({ platform: 'darwin', env: {}, exists: (p) => p === mac, regQuery: () => '' }), mac);
  assert.strictEqual(
    findChrome({ platform: 'linux', env: {}, exists: (p) => p === '/usr/bin/chromium', regQuery: () => '' }),
    '/usr/bin/chromium',
  );
});
