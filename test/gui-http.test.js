//  Интеграционные HTTP-тесты gui-server: живой сервер на случайном порту с ФЕЙКОВЫМ
//  движком (скрипт-заглушка вместо school-skills.js — браузера нет). Проверяем ровно
//  то, что обещано в Review Focus и не покрыто юнитами ядра: 409 на второй прогон,
//  «Забыть» без/с progress.jsonl, живучесть сервера при падении движка, разбор
//  выводов движка с посторонними строками. Тесты не лазают в репозиторий: вся работа
//  во временной папке (SCHOOL_AUTO_HOME), браузер не открывается (SCHOOL_AUTO_NO_BROWSER).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const GUI = path.join(__dirname, '..', 'gui-server.js');

// Фейковый движок: ведёт себя как school-skills.js для нужных флагов.
// --list-journals: сначала мусорную log-строку, потом массив журналов.
// прогон: спит ~1 с (чтобы успеть проверить 409), потом поток событий и run_end.
// файл-маркер CRASH в рабочей папке: падение без run_end (код 3) с текстом в stderr.
const FAKE_ENGINE = `
'use strict';
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
if (argv.includes('--list-journals')) {
  console.log(JSON.stringify({ event: 'journal_item_skipped', item: 'шум' }));
  console.log(JSON.stringify([{ id: '9', name: 'Журнал А' }]));
  process.exit(0);
}
if (fs.existsSync('CRASH')) { console.error('фейковый движок: браузер не поднят'); process.exit(3); }
(async () => {
  await sleep(1000);
  console.log(JSON.stringify({ event: 'run_start', dryRun: argv.includes('--dry-run') }));
  console.log(JSON.stringify({ event: 'journal_start', journalId: '9', journalName: 'Журнал А' }));
  console.log(JSON.stringify({ event: 'students_found', journalId: '9', count: 2, all: 2 }));
  console.log(JSON.stringify({ event: 'saved', journalId: '9', student: 'А А' }));
  console.log(JSON.stringify({ event: 'run_end', code: 0 }));
  process.exit(0);
})();
`;

function makeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'school-auto-http-'));
  fs.writeFileSync(path.join(home, 'school-skills.js'), FAKE_ENGINE, 'utf8');
  return home;
}

function startServer(home, t) {
  const proc = spawn(process.execPath, [GUI], {
    cwd: home,
    env: Object.assign({}, process.env, { SCHOOL_AUTO_HOME: home, SCHOOL_AUTO_NO_BROWSER: '1' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Порядок важен: сначала дождаться реального завершения процесса (Windows иначе
  // держит папку — EPERM), потом удалять с повторами на всякий случай.
  t.after(async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      await new Promise((r) => { proc.once('exit', r); proc.kill(); setTimeout(r, 3000); });
    }
    try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }); } catch {}
  });
  return new Promise((resolve, reject) => {
    const onData = (c) => {
      const m = String(c).match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) { proc.stdout.off('data', onData); resolve({ base: 'http://127.0.0.1:' + m[1], proc }); }
    };
    proc.stdout.on('data', onData);
    setTimeout(() => reject(new Error('gui-server не поднялся')), 10000);
  });
}

async function api(base, method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
}

async function waitNotRunning(base, timeoutMs = 8000) {
  const stop = Date.now() + timeoutMs;
  while (Date.now() < stop) {
    const s = await api(base, 'GET', '/api/state');
    if (s.json && s.json.running === false) return s.json;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('прогон так и не завершился');
}

test('/api/journals терпит посторонние строки до списка журналов', async (t) => {
  const home = makeHome(t);
  const { base } = await startServer(home, t);
  const r = await api(base, 'GET', '/api/journals');
  assert.strictEqual(r.status, 200);
  assert.deepEqual(r.json, [{ id: '9', name: 'Журнал А' }]);
});

test('«Забыть»: нет progress.jsonl — 200 без файла; есть — переименование в архив', async (t) => {
  const home = makeHome(t);
  const { base } = await startServer(home, t);
  const first = await api(base, 'POST', '/api/forget');
  assert.strictEqual(first.status, 200);
  assert.strictEqual(fs.readdirSync(home).filter((f) => f.startsWith('progress-archive-')).length, 0);
  fs.writeFileSync(path.join(home, 'progress.jsonl'), '{"event":"saved"}\n', 'utf8');
  const second = await api(base, 'POST', '/api/forget');
  assert.strictEqual(second.status, 200);
  assert.ok(!fs.existsSync(path.join(home, 'progress.jsonl')));
  assert.strictEqual(fs.readdirSync(home).filter((f) => /^progress-archive-.*\.jsonl$/.test(f)).length, 1);
});

test('второй прогон во время первого → 409; после run_end снова 200; первый не пострадал', async (t) => {
  const home = makeHome(t);
  const { base } = await startServer(home, t);
  const body = { mode: 'dry', journals: ['Журнал А'] };
  const first = await api(base, 'POST', '/api/run', body);
  assert.strictEqual(first.status, 200);
  const second = await api(base, 'POST', '/api/run', body);
  assert.strictEqual(second.status, 409);
  const st = await waitNotRunning(base);
  assert.strictEqual(st.exitCode, 0);
  assert.strictEqual(st.journals['9'].done, 1);
  const third = await api(base, 'POST', '/api/run', body);
  assert.strictEqual(third.status, 200);
  await waitNotRunning(base);
});

test('движок упал без run_end: сервер жив, running=false, exitCode и текст ошибки в state', async (t) => {
  const home = makeHome(t);
  fs.writeFileSync(path.join(home, 'CRASH'), '', 'utf8');
  const { base } = await startServer(home, t);
  const r = await api(base, 'POST', '/api/run', { mode: 'dry', journals: ['Журнал А'] });
  assert.strictEqual(r.status, 200);
  const st = await waitNotRunning(base);
  assert.strictEqual(st.exitCode, 3);
  assert.ok(st.errors.some((e) => String(e.text).includes('браузер не поднят')));
  const alive = await api(base, 'GET', '/api/state');
  assert.strictEqual(alive.status, 200);
});

test('рутины в stderr живого прогона НЕ становятся ошибками fatal в state', async (t) => {
  const home = makeHome(t);
  // фейковый движок с обычным stderr-шумом, но корректным run_end:
  fs.writeFileSync(path.join(home, 'school-skills.js'), FAKE_ENGINE.replace(
    "console.log(JSON.stringify({ event: 'run_start'",
    "console.error('обычное предупреждение движка'); console.log(JSON.stringify({ event: 'run_start'"
  ), 'utf8');
  const { base } = await startServer(home, t);
  await api(base, 'POST', '/api/run', { mode: 'dry', journals: ['Журнал А'] });
  const st = await waitNotRunning(base);
  assert.strictEqual(st.exitCode, 0);
  assert.strictEqual(st.errors.length, 0);
});
