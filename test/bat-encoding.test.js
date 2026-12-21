//  Кодировка батников: cmd.exe читает .bat в кодовой странице системы (на русской
//  Windows — OEM 866), поэтому ЛЮБОЙ не-ASCII байт внутри .bat — лотерея на чужой
//  машине (кракозябры, «нет такой команды»). Правило: все .bat — чистый ASCII.
//  Русские тексты: сообщения печатает Node (WriteConsoleW — без зависимости от
//  кодовой страницы), русские фильтры журналов лежат в UTF-8-файлах filter-*.txt.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const bats = fs.readdirSync(root).filter((f) => f.endsWith('.bat'));

test('в проекте есть батники (тест не «усох», пока их удаляют)', () => {
  assert.ok(bats.length >= 5, 'найдено батников: ' + bats.length);
});

test('каждый .bat — чистый ASCII: ни одного байта >= 0x80 и без BOM', () => {
  for (const f of bats) {
    const buf = fs.readFileSync(path.join(root, f));
    const bad = buf.findIndex((b) => b >= 0x80);
    assert.strictEqual(bad, -1, f + ': не-ASCII байт 0x' + (bad >= 0 ? buf[bad].toString(16) : '') + ' — батник сломается на машине с другой кодовой страницей');
    assert.ok(!buf.slice(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), f + ': BOM ломает первую строку @echo off');
  }
});
