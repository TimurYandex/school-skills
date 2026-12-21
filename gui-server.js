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

// ------------------------------------------------------------------ HTTP-слой
// Тонкая обвязка над ядром выше: приём запросов, запуск движка дочерним
// процессом с существующими флагами, трансляция его stdout на страницу (SSE).
// Вся логика решений остаётся в чистых функциях (test/gui-core.test.js).
if (require.main === module) {
  const http = require('http');
  const fs = require('fs');
  const path = require('path');
  const { spawn } = require('child_process');

  const ROOT = __dirname;
  const ENGINE = path.join(ROOT, 'school-skills.js');
  const JOURNAL_FILE = path.join(ROOT, 'my-journals.txt');
  const PROGRESS_FILE = path.join(ROOT, 'progress.jsonl');

  // Состояние гонки «идёт прогон» — в замыкании сервера; повторный запуск
  // запрещён до run_end (страница и так шлёт одну кнопку, но защитимся).
  let uiState = initialUiState();
  let runChild = null;
  const sseClients = new Set();

  function broadcast() {
    const payload = 'data: ' + JSON.stringify(uiState) + '\n\n';
    for (const res of sseClients) { res.write(payload); }
  }

  function applyEvent(ev) {
    if (!ev) return;
    uiState = runUiReducer(uiState, ev);
    broadcast();
  }

  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
  }

  // Тело запроса разбираем вручную (JSON), без фреймворков.
  function readBody(req) {
    return new Promise((resolve) => {
      let buf = '';
      req.on('data', (c) => { buf += c; if (buf.length > 1e6) req.destroy(); });
      req.on('end', () => { try { resolve(JSON.parse(buf || '{}')); } catch { resolve(null); } });
      req.on('error', () => resolve(null));
    });
  }

  // Один вызов движка с собором stdout/stderr в строки.
  function runEngine(args) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [ENGINE].concat(args), { cwd: ROOT });
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { err += c; });
      child.on('error', (e) => resolve({ code: 1, out, err: err + e.message }));
      child.on('close', (code) => resolve({ code, out, err }));
    });
  }

  const server = http.createServer(async (req, res) => {
    let url = (req.url || '/').split('?')[0].replace(/\/{2,}/g, '/');

    if (req.method === 'GET' && url === '/') {
      const page = path.join(ROOT, 'public', 'index.html');
      if (fs.existsSync(page)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(page));
      } else {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('gui-server работает; страница public/index.html появится следующим шагом.');
      }
      return;
    }

    if (req.method === 'GET' && url === '/api/journals') {
      const r = await runEngine(['--list-journals']);
      if (r.code === 0) {
        try { sendJson(res, 200, JSON.parse(r.out.trim())); }
        catch { sendJson(res, 500, { error: 'неожиданный вывод движка: ' + r.out.slice(0, 200) }); }
      } else {
        sendJson(res, 500, { error: r.err.trim() || 'движок завершился с кодом ' + r.code });
      }
      return;
    }

    if (req.method === 'POST' && url === '/api/run') {
      if (runChild) { sendJson(res, 409, { error: 'прогон уже идёт — дождитесь его окончания' }); return; }
      const body = await readBody(req);
      if (!body || (body.mode !== 'dry' && body.mode !== 'real') || !Array.isArray(body.journals) || body.journals.length === 0) {
        sendJson(res, 400, { error: 'нужно {mode: "dry"|"real", journals: [имена]}' });
        return;
      }
      fs.writeFileSync(JOURNAL_FILE, journalFilterText(body.journals), 'utf8');
      const args = ['--journal-file', 'my-journals.txt'];
      if (body.mode === 'dry') args.push('--dry-run');
      applyEvent({ event: 'run_start', dryRun: body.mode === 'dry' });
      runChild = spawn(process.execPath, [ENGINE].concat(args), { cwd: ROOT });
      let buf = '';
      runChild.stdout.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          applyEvent(parseEventLine(buf.slice(0, i)));
          buf = buf.slice(i + 1);
        }
      });
      runChild.stderr.on('data', (c) => {
        // служебные сообщения движка в stderr — на страницу текстом ошибки
        applyEvent({ event: 'fatal', error: String(c) });
      });
      runChild.on('close', (code) => {
        if (buf.trim()) applyEvent(parseEventLine(buf));
        // если движок оборвался без run_end — гасим running сами, сервер обязан остаться живым
        if (uiState.running) applyEvent({ event: 'run_end', code: code == null ? 1 : code });
        runChild = null;
      });
      runChild.on('error', (e) => {
        applyEvent({ event: 'fatal', error: 'не удалось запустить движок: ' + e.message });
      });
      sendJson(res, 200, { started: true, mode: body.mode });
      return;
    }

    if (req.method === 'GET' && url === '/api/state') { sendJson(res, 200, uiState); return; }

    if (req.method === 'GET' && url === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      res.write('data: ' + JSON.stringify(uiState) + '\n\n');
      sseClients.add(res);
      req.on('close', () => { sseClients.delete(res); });
      return;
    }

    if (req.method === 'POST' && url === '/api/forget') {
      // «Забыть уже сделанное» = переименование журнала прогресса в архив (данные остаются).
      if (fs.existsSync(PROGRESS_FILE)) {
        fs.renameSync(PROGRESS_FILE, path.join(ROOT, progressArchiveName(new Date())));
      }
      sendJson(res, 200, { forgotten: true });
      return;
    }

    if (req.method === 'POST' && url === '/api/exit') {
      sendJson(res, 200, { bye: true });
      setTimeout(() => process.exit(0), 100);
      return;
    }

    sendJson(res, 404, { error: 'неизвестный запрос ' + url });
  });

  server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    const url = 'http://127.0.0.1:' + addr.port + '/';
    console.log('gui-server: ' + url);
    // открыть страницу в браузере учителя (стандартный способ для Windows)
    spawn('cmd', ['/c', 'start', '', url], { cwd: ROOT, stdio: 'ignore' });
  });

  // heartbeat для SSE, чтобы посредники не обрывали молчаливое соединение
  setInterval(() => {
    for (const res of sseClients) { res.write(':hb\n\n'); }
  }, 15000).unref();
}
