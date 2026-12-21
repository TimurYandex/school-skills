//  Пути userDataDir: относительный разрешается от каталога файла конфигурации,
//  чтобы папку со скриптом можно было перенести на любой компьютер без правок.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolveUserDataDir, isDefaultChromeUserDataDir } = require('../school-skills.js');

const CFG_DIR = 'D:\\school';
const CFG_FILE = 'D:\\school\\school-config.json';

test('пустое значение / ключа нет — стандартный каталог рядом с конфигом', () => {
  const def = 'D:\\school\\chrome-automation-profile';
  assert.strictEqual(resolveUserDataDir('', CFG_FILE), def);
  assert.strictEqual(resolveUserDataDir(undefined, CFG_FILE), def);
  assert.strictEqual(resolveUserDataDir(null, CFG_FILE), def);
  assert.strictEqual(resolveUserDataDir('   ', CFG_FILE), def);
});

test('относительный путь разрешается от каталога КОНФИГА, а не от cwd', () => {
  assert.strictEqual(resolveUserDataDir('chrome-automation-profile', CFG_FILE), 'D:\\school\\chrome-automation-profile');
  assert.strictEqual(resolveUserDataDir('..\\profile', CFG_FILE), 'D:\\profile');
  assert.strictEqual(resolveUserDataDir('sub\\dir\\profile', CFG_FILE), 'D:\\school\\sub\\dir\\profile');
});

test('абсолютный путь (диск или UNC) остаётся без изменений', () => {
  assert.strictEqual(resolveUserDataDir('Z:\\profiles\\chrome', CFG_FILE), 'Z:\\profiles\\chrome');
  assert.strictEqual(resolveUserDataDir('C:\\Users\\any\\chrome-profile', CFG_FILE), 'C:\\Users\\any\\chrome-profile');
  assert.strictEqual(resolveUserDataDir('\\\\server\\share\\profile', CFG_FILE), '\\\\server\\share\\profile');
});

test('относительный путь и guard дефолтного профиля не путаются', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\timur\\AppData\\Local' };
  // обычный относительный профиль — не дефолтный:
  assert.ok(!isDefaultChromeUserDataDir(resolveUserDataDir('chrome-automation-profile', CFG_FILE), env));
  // а если конфиг лежит в LOCALAPPDATA и там прописан относительный путь к дефолтному
  // каталогу Chrome — guard срабатывает уже по РАЗРЕШЁННОМУ пути:
  const cfg2 = 'C:\\Users\\timur\\AppData\\Local\\cfg.json';
  const def = resolveUserDataDir('Google\\Chrome\\User Data', cfg2);
  assert.ok(isDefaultChromeUserDataDir(def, env));
});
