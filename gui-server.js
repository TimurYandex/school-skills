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

// Разбор stdout режима --list-journals: берёт ПОСЛЕДНЮЮ непустую строку, которая
// является JSON-массивом (collectJournals пишет в stdout и свои log()-строки —
// они не должны ломать GUI). Ни одной строки-массива — null (вызовущий даст 500).
function parseJournalsStdout(out) {
  const lines = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const v = JSON.parse(lines[i]);
      if (Array.isArray(v)) return v;
    } catch {}
  }
  return null;
}

module.exports = { parseEventLine, initialUiState, runUiReducer, journalFilterText, progressArchiveName, parseJournalsStdout };

// ------------------------------------------------------------------ HTTP-слой
// Тонкая обвязка над ядром выше: приём запросов, запуск движка дочерним
// процессом с существующими флагами, трансляция его stdout на страницу (SSE).
// Вся логика решений остаётся в чистых функциях (test/gui-core.test.js).
if (require.main === module) {
  const http = require('http');
  const fs = require('fs');
  const path = require('path');
  const { spawn } = require('child_process');

  const ROOT = process.env.SCHOOL_AUTO_HOME
    ? path.resolve(process.env.SCHOOL_AUTO_HOME) // интеграционные тесты запускают сервер во временной папке
    : __dirname;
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

  // Один вызов движка с собором stdout/stderr в строки (с предохранителем:
  // зависший Chrome не должен держать запрос вечно). 5 минут: холодный пуск
  // Chrome + МЭШ в --list-journals реально занимает больше двух минут.
  // timeoutMs = 0 — без предохранителя (для --list-journals: там окно входа
  // живёт, пока учитель сам его не закроет, и движок честно ждёт его входа).
  function runEngine(args, timeoutMs = 300000) {
    return new Promise((resolve) => {
      const child = spawn(process.execPath, [ENGINE].concat(args), { cwd: ROOT });
      let out = '';
      let err = '';
      let done = false;
      const finish = (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ code, out, err }); } };
      const timer = setTimeout(() => { err += (err ? '\n' : '') + 'движок не ответил за отведённое время (Chrome, вероятно, завис)'; child.kill(); finish(124); }, timeoutMs);
      if (timeoutMs <= 0) clearTimeout(timer);
      timer.unref();
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { err += c; });
      child.on('error', (e) => { err += e.message; finish(1); });
      child.on('close', (code) => finish(code));
    });
  }

  async function handle(req, res) {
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
      // без таймаута: движок держит окно входа открытым, пока учитель входит сам
      const r = await runEngine(['--list-journals'], 0);
      const list = r.code === 0 ? parseJournalsStdout(r.out) : null;
      if (list) { sendJson(res, 200, list); }
      else { sendJson(res, 500, { error: r.err.trim() || 'движок завершился с кодом ' + r.code }); }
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
      // stderr прогона — это штатные предупреждения движка (они и так пишутся в
      // errors.log); на страницу они попадают ОДИН РАЗ и только при жёстком
      // падении, когда движок не успел сам сообщить исход через поток событий.
      let runErr = '';
      runChild.stderr.on('data', (c) => { runErr += c; });
      runChild.on('close', (code) => {
        if (buf.trim()) applyEvent(parseEventLine(buf));
        // если движок оборвался без run_end — гасим running сами, сервер обязан остаться живым
        if (uiState.running) {
          if (runErr.trim()) applyEvent({ event: 'fatal', error: runErr.trim() });
          applyEvent({ event: 'run_end', code: code == null ? 1 : code });
        }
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
      res.on('error', () => { sseClients.delete(res); }); // оборванный учителем поток не должен ронять сервер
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
      // «Выход» во время прогона: сначала гасим движок (иначе его окно Chrome
      // продолжал бы работать без страницы), потом сервер.
      if (runChild) { try { runChild.kill(); } catch {} }
      sendJson(res, 200, { bye: true });
      setTimeout(() => process.exit(0), 100);
      return;
    }

    sendJson(res, 404, { error: 'неизвестный запрос ' + url });
  }

  // Непредвиденная ошибка в обработчике (занятый файл, оборванный запрос) не убивает
  // сервер: «сервер жив» — обещание этой функции учителю.
  const server = http.createServer((req, res) => {
    Promise.resolve(handle(req, res)).catch((e) => {
      try { sendJson(res, 500, { error: 'внутренняя ошибка сервера: ' + e.message }); } catch {}
    });
  });

  server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    const url = 'http://127.0.0.1:' + addr.port + '/';
    console.log('gui-server: ' + url);
    // открыть страницу в браузере учителя (стандартный способ для Windows);
    // в интеграционных тестах браузер не поднимается
    if (!process.env.SCHOOL_AUTO_NO_BROWSER) {
      spawn('cmd', ['/c', 'start', '', url], { cwd: ROOT, stdio: 'ignore' });
    }
  });

  // heartbeat для SSE, чтобы посредники не обрывали молчаливое соединение
  setInterval(() => {
    for (const res of sseClients) { res.write(':hb\n\n'); }
  }, 15000).unref();
}
