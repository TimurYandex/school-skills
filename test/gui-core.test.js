//  Чистое ядро gui-server: сведение потока событий движка в состояние UI,
//  текст фильтра журналов, имя архива progress.jsonl. Браузера и HTTP здесь
//  нет — только таблица истинности решений (Review Focus плана здесь же).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseEventLine, initialUiState, runUiReducer,
  journalFilterText, progressArchiveName, parseJournalsStdout,
} = require('../gui-server.js');

test('строка события парсится; мусор и пустота — null (страница не падает)', () => {
  assert.deepEqual(parseEventLine('{"event":"run_start","dryRun":false}'), { event: 'run_start', dryRun: false });
  assert.strictEqual(parseEventLine('не json'), null);
  assert.strictEqual(parseEventLine(''), null);
  assert.strictEqual(parseEventLine('   '), null);
  assert.strictEqual(parseEventLine('[1,2]'), null); // валидный JSON, но не объект события
});

test('полный вымышленный прогон двух журналов сводится в итоговый state', () => {
  const events = [
    { event: 'run_start', dryRun: false },
    { event: 'journal_start', journalId: 'j1', journalName: 'Информатика 9-А' },
    { event: 'students_found', journalId: 'j1', count: 2, all: 2 },
    { event: 'skipped_done', journalId: 'j1', student: 'А А' },
    { event: 'saved', journalId: 'j1', student: 'Б Б' },
    { event: 'journal_done', journalId: 'j1' },
    { event: 'journal_start', journalId: 'j2', journalName: 'Информатика 9-Б' },
    { event: 'students_found', journalId: 'j2', count: 2, all: 2 },
    { event: 'no_button', journalId: 'j2', student: 'В В' },
    { event: 'error', journalId: 'j2', student: 'Г Г', error: 'сбой формы' },
    { event: 'journal_done', journalId: 'j2' },
    { event: 'run_end', code: 0 },
  ];
  let s = initialUiState();
  for (const e of events) s = runUiReducer(s, e);
  assert.strictEqual(s.running, false);
  assert.strictEqual(s.mode, 'real');
  assert.strictEqual(s.exitCode, 0);
  assert.deepEqual(s.order, ['j1', 'j2']);
  assert.deepEqual(s.journals.j1, { name: 'Информатика 9-А', total: 2, done: 2, errors: 0 });
  assert.deepEqual(s.journals.j2, { name: 'Информатика 9-Б', total: 2, done: 0, errors: 2 });
  assert.strictEqual(s.current, 'Г Г');
});

test('dry-прогон помечает режим dry; dry_run и already_done считаются сделанными', () => {
  let s = initialUiState();
  s = runUiReducer(s, { event: 'run_start', dryRun: true });
  s = runUiReducer(s, { event: 'journal_start', journalId: 'j1', journalName: 'Х' });
  s = runUiReducer(s, { event: 'dry_run', journalId: 'j1', student: 'А' });
  s = runUiReducer(s, { event: 'already_done', journalId: 'j1', student: 'Б' });
  assert.strictEqual(s.mode, 'dry');
  assert.strictEqual(s.journals.j1.done, 2);
});

test('fatal: текст ошибки в state, run_end гасит running; сервер жив', () => {
  let s = initialUiState();
  s = runUiReducer(s, { event: 'run_start', dryRun: false });
  s = runUiReducer(s, { event: 'fatal', error: 'браузер не поднят' });
  s = runUiReducer(s, { event: 'run_end', code: 1 });
  assert.strictEqual(s.running, false);
  assert.strictEqual(s.exitCode, 1);
  assert.ok(s.errors.some((e) => String(e.text).includes('браузер не поднят')));
});

test('неизвестные события (journal_empty и прочие) игнорируются без падения', () => {
  let s = initialUiState();
  s = runUiReducer(s, { event: 'journal_start', journalId: 'j1', journalName: 'Пустой' });
  s = runUiReducer(s, { event: 'journal_empty', journalId: 'j1', journalName: 'Пустой' });
  s = runUiReducer(s, { event: 'какое-то_будущее_событие', foo: 1 });
  assert.strictEqual(s.journals.j1.done, 0);
  assert.strictEqual(s.journals.j1.errors, 0);
});

test('редьюсер не мутирует переданный state', () => {
  const s0 = initialUiState();
  const snapshot = JSON.stringify(s0);
  runUiReducer(s0, { event: 'run_start', dryRun: false });
  runUiReducer(s0, { event: 'journal_start', journalId: 'j1', journalName: 'Х' });
  assert.strictEqual(JSON.stringify(s0), snapshot);
});

test('journalFilterText: каждое имя с новой строки, CRLF, завершающий перевод', () => {
  assert.strictEqual(journalFilterText(['А', 'Б']), 'А\r\nБ\r\n');
  assert.strictEqual(journalFilterText([]), '');
});

test('progressArchiveName: детерминированный ASCII-имя на дату', () => {
  const name = progressArchiveName(new Date(2026, 11, 22, 12, 34, 56));
  assert.strictEqual(name, 'progress-archive-2026-12-22T12-34-56.jsonl');
  // чистый ASCII — файл переживёт любую кодовую страницу
  assert.ok(!/[^\x20-\x7E]/.test(name));
});

test('parseJournalsStdout: берёт ПОСЛЕДНЯЮ строку-массив, шум движка до неё допустим', () => {
  const arr = JSON.stringify([{ id: '1', name: 'Журнал А' }]);
  assert.deepEqual(parseJournalsStdout(arr + '\n'), [{ id: '1', name: 'Журнал А' }]);
  // collectJournals пишет log()-строки в stdout — список всё равно находится
  const noisy = '{"event":"journal_item_skipped","item":"х"}\r\n' + arr + '\n';
  assert.deepEqual(parseJournalsStdout(noisy), [{ id: '1', name: 'Журнал А' }]);
  assert.strictEqual(parseJournalsStdout('вовсе не json\n'), null);
  assert.strictEqual(parseJournalsStdout(''), null);
  assert.strictEqual(parseJournalsStdout('{"a":1}'), null); // объект — не массив журналов
});
