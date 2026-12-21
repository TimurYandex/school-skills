'use strict';

// Тесты чистой логики возобновления: loadDone читает progress.jsonl и возвращает
// множество финальных пар "journalId|studentKey".
// Правила: 'saved'/'already_done'/... — финал; 'dry_run' — финал ТОЛЬКО в dry-режиме;
// 'start' без финала — не финал.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadDone } = require('../school-skills.js');

function tempProgress(events) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'school-auto-resume-'));
  const f = path.join(dir, 'progress.jsonl');
  const lines = events.map((e) => JSON.stringify(Object.assign({ t: '2026-12-18T00:00:00.000Z' }, e)));
  fs.writeFileSync(f, lines.join('\n') + '\n');
  return f;
}

test('боевой прогон: saved — финал, dry_run — НЕ финал, start без финала — не финал', () => {
  const f = tempProgress([
    { event: 'saved', journalId: 'j1', studentKey: 's1' },
    { event: 'dry_run', journalId: 'j2', studentKey: 's2' },
    { event: 'start', journalId: 'j3', studentKey: 's3' },
  ]);
  const done = loadDone(f, false);
  assert.ok(done.has('j1|s1'), 'saved должен быть финалом');
  assert.ok(!done.has('j2|s2'), 'dry_run НЕ должен быть финалом боевого прогона');
  assert.ok(!done.has('j3|s3'), 'start без финала не должен быть в множестве');
});

test('dry-режим: dry_run — финал', () => {
  const f = tempProgress([
    { event: 'dry_run', journalId: 'j2', studentKey: 's2' },
  ]);
  const done = loadDone(f, true);
  assert.ok(done.has('j2|s2'), 'в dry-режиме dry_run должен быть финалом');
});

test('save_disabled — НЕ финал: кнопка могла быть неактивна из-за непринятого форма-изменения (Осянина в бою); такого ученика перечитываем каждый прогон', () => {
  const f = tempProgress([
    { event: 'save_disabled', journalId: 'j4', studentKey: 's4' },
  ]);
  const done = loadDone(f, false);
  assert.ok(!done.has('j4|s4'), 'save_disabled ненадёжен и не должен считать ученика сделанным');
});

test('no_button — НЕ финал (в обоих режимах): на медленной машине кнопка могла просто',
  'не дождаться серверного ответа; ложный no_button не закрывает ученика навсегда', () => {
  const f = tempProgress([
    { event: 'no_button', journalId: 'j5', studentKey: 's5' },
  ]);
  assert.ok(!loadDone(f, false).has('j5|s5'), 'боевой: такого ученика перечитываем');
  assert.ok(!loadDone(f, true).has('j5|s5'), 'dry: тоже перечитываем');
});
