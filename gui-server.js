/*
 * gui-server.js — локальная страница запуска для учителя (школа-авто).
 *
 * Что это: маленький HTTP-сервер на 127.0.0.1 (только встроенные модули Node),
 * который даёт учителю одну страницу с кнопками: отметить свои журналы,
 * запустить репетицию или боевой прогон, «забыть уже сделанное». Сам он ничего
 * не знает про МЭШ — он запускает school-skills.js дочерним процессом с уже
 * существующими флагами (--journal-file, --dry-run, --list-journals) и
 * транслирует его stdout (поток JSON-событий) на страницу.
 *
 * Запуск:  node gui-server.js        (откроет страницу в браузере по умолчанию)
 *
 * Этот файл намеренно разделён: вся ЛОГИКА — чистые функции ниже (тестуются в
 * test/gui-core.test.js без браузера и без сети), а HTTP/процессы — тонкая
 * обвязка (добавляется в следующем шаге).
 */
'use strict';

// ------------------------------------------------------ разбор потока событий

// Строка stdout движка -> объект события; мусор, пустые строки и не-объекты — null.
// Страница никогда не падает из-за повреждённой строки: такие строки просто пропадают.
function parseEventLine(line) {
  const t = String(line == null ? '' : line).trim();
  if (!t) return null;
  let o; try { o = JSON.parse(t); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o) || typeof o.event !== 'string') return null;
  return o;
}

// ------------------------------------------------------ состояние UI

function initialUiState() {
  return { running: false, mode: null, order: [], journals: {}, current: null, errors: [], exitCode: null };
}

// Чистый редьюсер: поток событий движка -> состояние для страницы.
// journals[id] = { name, total, done, errors }; order — порядок журналов прогона.
// Никаких мутаций входного state — страница и SSE получают новое значение целиком.
function bump(s, id, field) {
  const j = s.journals[id] || { name: '', total: null, done: 0, errors: 0 };
  s.journals[id] = Object.assign({}, j);
  s.journals[id][field] += 1;
  if (!s.order.includes(id)) s.order.push(id);
}

function runUiReducer(state, ev) {
  const s = { ...state, order: state.order.slice(), journals: { ...state.journals }, errors: state.errors.slice() };
  switch (ev.event) {
    case 'run_start':
      s.running = true;
      s.mode = ev.dryRun ? 'dry' : 'real';
      s.order = []; s.journals = {}; s.current = null; s.errors = []; s.exitCode = null;
      break;
    case 'journal_start':
      s.journals[ev.journalId] = { name: ev.journalName, total: null, done: 0, errors: 0 };
      s.order.push(ev.journalId);
      break;
    case 'students_found':
      if (s.journals[ev.journalId]) s.journals[ev.journalId] = Object.assign({}, s.journals[ev.journalId], { total: ev.count });
      break;
    case 'skipped_done': case 'saved': case 'already_done': case 'dry_run':
      bump(s, ev.journalId, 'done');
      s.current = ev.student || null;
      break;
    case 'no_button': case 'error':
      bump(s, ev.journalId, 'errors');
      s.current = ev.student || null;
      if (typeof ev.error === 'string') s.errors.push({ text: ev.error, student: ev.student || null });
      break;
    case 'fatal':
      s.errors.push({ text: String(ev.error || 'fatal'), student: null });
      s.current = null;
      break;
    case 'run_end':
      s.running = false;
      s.exitCode = typeof ev.code === 'number' ? ev.code : null;
      break;
    default:
      break; // неизвестные будущие события не должны ломать страницу
  }
  return s;
}

// ------------------------------------------------------ файлы для движка

// Содержимое my-journals.txt для существующего --journal-file: каждое имя
// отдельной строкой (UTF-8 пишет fs), CRLF и завершающий перевод — как в наших filter-*.txt.
function journalFilterText(names) {
  return names.map((n) => String(n)).join('\r\n') + (names.length ? '\r\n' : '');
}

// Имя архива progress.jsonl («Забыть уже сделанное» = переименование, а не удаление:
// данные остаются, ручное удаление файла уходит из инструкций). Чистый ASCII.
function progressArchiveName(now) {
  const p = (n) => String(n).padStart(2, '0');
  return 'progress-archive-' + now.getFullYear() + '-' + p(now.getMonth() + 1) + '-' + p(now.getDate()) +
    'T' + p(now.getHours()) + '-' + p(now.getMinutes()) + '-' + p(now.getSeconds()) + '.jsonl';
}

module.exports = { parseEventLine, initialUiState, runUiReducer, journalFilterText, progressArchiveName };

// HTTP-слой, запуск прогонов и SSE добавляются следующим шагом; прямое выполнение
// файла пока только сообщает, что сервера ещё нет.
if (require.main === module) {
  console.log('gui-server: HTTP-слой появится следующим шагом (сейчас существует только чистое ядро).');
}
