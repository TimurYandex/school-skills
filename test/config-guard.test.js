//  Guard: с Chrome 136 нельзя автоматизировать дефолтный каталог данных Chrome.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isDefaultChromeUserDataDir } = require('../school-skills.js');

test('дефолтный каталог данных Chrome распознаётся', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\timur\\AppData\\Local' };
  assert.ok(isDefaultChromeUserDataDir('C:\\Users\\timur\\AppData\\Local\\Google\\Chrome\\User Data', env));
  assert.ok(isDefaultChromeUserDataDir('C:\\Users\\timur\\AppData\\Local\\Google\\Chrome\\User Data\\', env));
  assert.ok(isDefaultChromeUserDataDir('c:\\users\\timur\\appdata\\local\\google\\chrome\\user data', env));
});

test('другие каталоги дефолтным не считаются', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\timur\\AppData\\Local' };
  assert.ok(!isDefaultChromeUserDataDir('Z:\\Strata\\school-auto\\chrome-automation-profile', env));
  assert.ok(!isDefaultChromeUserDataDir('C:\\Users\\other\\AppData\\Local\\Google\\Chrome\\User Data', env));
  assert.ok(!isDefaultChromeUserDataDir('', env));
  assert.ok(!isDefaultChromeUserDataDir('C:\\Users\\timur\\AppData\\Local\\Google\\Chrome\\User Data', {}));
});
