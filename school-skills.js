#!/usr/bin/env node
/**
 * school-skills.js — автономная автоматизация «Оценка учебных умений» в МЭШ (school.mos.ru)
 *
 * Программа: открыть журнал учителя -> собрать ВСЕ журналы (выпадающий список в шапке)
 * -> в каждом журнале перебрать ВСЕХ учеников по порядку -> для каждого:
 *   клик по имени -> карточка -> «Оценить учебные умения» (или «Повторно оценить…»)
 *   -> панель: если везде целевой ответ -> Отмена; иначе -> выбрать целевой ответ
 *      во всех группах -> Сохранить -> Закрыть.
 *
 * Лог: progress.jsonl — по строке на событие, дописывается сразу. По нему скрипт
 * возобновляется после падения (завершённые пары журнал+ученик пропускаются).
 * Ошибки: errors.log + скриншоты в screenshots/.
 *
 * Запуск:
 *   node school-skills.js                                   # все журналы, все ученики
 *   node school-skills.js --dry-run                         # пройти всё, НЕ сохраняя
 *   node school-skills.js --journal "Информатика 9-Г 1гр"   # только этот журнал (подстрока)
 *   node school-skills.js --journal 12964155                # журнал по ID
 *   node school-skills.js --journal-file filter-informatika.txt  # фильтр из UTF-8-файла (для .bat)
 *   node school-skills.js --journal "…" --student "Соколова Анна"  # только этот ученик
 *   При несовпадении журнала или ученика — ничего не делается (exit 0, в логе причина).
 *   node school-skills.js --chrome-path                     # только напечатать найденный путь к Chrome
 *   node school-skills.js --list-journals                   # только напечатать список журналов (JSON, для GUI)
 *
 * Профиль браузера: в school-config.json должен быть УКАЗАН ОТДЕЛЬНЫЙ каталог
 * (chrome-automation-profile в этой папке — путь можно писать относительно скрипта),
 * а НЕ дефолтный "...Google\Chrome\User Data":
 * с Chrome 136 дефолтный профиль автоматизировать нельзя. Сам Chrome скрипт находит
 * сам (config chromePath -> реестр -> стандартные пути). Ваш обычный Chrome можно
 * не закрывать. Первый вход в school.mos.ru — один раз: первый-вход-в-школу.bat.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { chromium } = require('playwright-core');

// ---------------------------------------------------------------- аргументы
const argv = process.argv.slice(2);
function argVal(name) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === name && i + 1 < argv.length) return argv[i + 1];
    if (a.startsWith(name + '=')) return a.slice(name.length + 1);
  }
  return null;
}
const DRY_RUN = argv.includes('--dry-run');
const ONLY_STUDENT = argVal('--student');   // точное имя ученика внутри журнала
const CONFIG_PATH = argVal('--config') || path.join(__dirname, 'school-config.json');

// "BOM" в начале файла (его добавляет, например, Блокнот) ломает JSON.parse — убираем.
const CFG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''));
const TARGET_ANSWER = CFG.targetAnswer || 'Почти всегда';
const OUT_DIR = CFG.outDir || __dirname;
const PROGRESS = path.join(OUT_DIR, 'progress.jsonl');
const ERRLOG = path.join(OUT_DIR, 'errors.log');
const SHOTS = path.join(OUT_DIR, 'screenshots');

const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

// Фильтр журналов: --journal "имя" (подстрока, регистронезависимо) или числовой ID,
// либо --journal-file файл.txt — значение фильтра читается из UTF-8-файла. Файловый
// вариант нужен для батников: .bat-файлы у нас чистый ASCII (парсер cmd читает их в
// кодовой странице системы), а русские слова фильтра живут в UTF-8-файле, который
// Node читает одинаково правильно на любой Windows. --journal имеет приоритет.
// Разбор содержимого: BOM убираем, берём первую непустую строку (файл мог быть
// открыт в Блокноте и испорчен переносом строки на конце).
function parseJournalFilterFile(text) {
  const lines = String(text == null ? '' : text)
    .replace(/^\\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => norm(l))
    .filter((l) => l);
  return lines[0] || null;
}
function readJournalFilterFile() {
  const raw = argVal('--journal-file');
  if (!raw) return null;
  const f = path.isAbsolute(raw) ? raw : path.resolve(__dirname, raw);
  if (!fs.existsSync(f)) {
    errlog('--journal-file: файл не найден: ' + f);
    process.exit(2);
  }
  const val = parseJournalFilterFile(fs.readFileSync(f, 'utf8'));
  if (!val) {
    errlog('--journal-file: файл пуст (нет непустых строк): ' + f);
    process.exit(2);
  }
  return val;
}
const ONLY_JOURNAL = argVal('--journal') || readJournalFilterFile();

// С Chrome 136 флаги отладки (--remote-debugging-*) игнорируются в ДЕФОЛТНОМ каталоге
// данных Chrome ("...\Google\Chrome\User Data") — браузер открывается, но скрипт им
// управлять не может. Проверяем это сразу, чтобы сразу дать понятную ошибку.
function isDefaultChromeUserDataDir(dir, env) {
  env = env || process.env;
  if (!dir || !env.LOCALAPPDATA) return false;
  const def = path.win32.normalize(path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data')).toLowerCase();
  const got = path.win32.normalize(path.resolve(dir)).toLowerCase();
  return got === def;
}

// ---------------------------------------------------------------- пути конфигу
// userDataDir ДОПУСТИМО ОТНОСИТЕЛЬНЫЙ: разрешаем от каталога файла конфигурации,
// чтобы папку со скриптом можно было перенести на любой компьютер без правки
// school-config.json. Пусто / ключа нет = стандартное место:
// chrome-automation-profile рядом со скриптом. Абсолютный путь — как есть.
function resolveUserDataDir(raw, configPath) {
  const val = String(raw == null ? '' : raw).trim() || 'chrome-automation-profile';
  if (path.isAbsolute(val)) return path.normalize(val);
  return path.resolve(path.dirname(configPath), val);
}
// Реальный каталог профиля: из конфига (может быть относительным) -> абсолютный путь.
const USER_DATA_DIR = resolveUserDataDir(CFG.userDataDir, CONFIG_PATH);

// ---------------------------------------------------------------- поиск Chrome
// channel:'chrome' знает только стандартные пути установки; реально Chrome стоит где
// угодно (Program Files, Program Files (x86), профиль пользователя...). Ищем сами:
// 1) chromePath из school-config.json (для экзотичных установок), 2) реестр Windows
// (App Paths — туда пишет любой установщик), 3) стандартные каталоги.
// Разбор вывода `reg query ... /ve`: значение — строка после REG_SZ.
function parseRegQueryValue(stdout) {
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = line.match(/REG_SZ\s+(\S.*)/);
    if (m) return m[1].trim();
  }
  return null;
}

// Чистая функция: все внешние зависимости инжектируются (exists/regQuery), чтобы
// логику поиска можно было тестировать без реальной системы. Возвращает путь к
// chrome.exe или null.
function findChrome({ chromePath, platform, env, exists, regQuery } = {}) {
  platform = platform || process.platform;
  env = env || process.env;
  exists = exists || ((p) => fs.existsSync(p));
  regQuery = regQuery || ((hive) => {
    try {
      return execSync('reg query "' + hive + '" /ve', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return '';
    }
  });

  const explicit = String(chromePath == null ? '' : chromePath).trim();
  if (explicit && exists(explicit)) return explicit;

  if (platform === 'win32') {
    const cands = [];
    for (const hive of [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    ]) {
      const v = parseRegQueryValue(regQuery(hive));
      if (v && exists(v)) cands.push(v);
    }
    for (const key of ['ProgramW6432', 'ProgramFiles', 'ProgramFiles(x86)']) {
      if (env[key]) cands.push(path.win32.join(env[key], 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
    if (env.LOCALAPPDATA) {
      cands.push(path.win32.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
    for (const c of cands) if (exists(c)) return c;
  } else if (platform === 'darwin') {
    const cands = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
    for (const c of cands) if (exists(c)) return c;
  } else {
    const cands = ['/opt/google/chrome/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
    for (const c of cands) if (exists(c)) return c;
  }
  return null;
}

// ---------------------------------------------------------------- селекторы (проверены на живой странице)
const SEL = {
  journalSelect: '[data-test-id="leftControlHeadSelectGroup-selectSingleWrapper"]',
  journalItem: '[data-test-id^="leftControlHeadSelectGroup-"][data-test-id$="-listItemBox"]',
  studentMarker: '[data-test-id^="studentCellInfoComments-"]',
  // страница /journal/my — список параллелей; карточки журналов появляются после раскрытия
  classListSection: '[data-test-id^="journalListSection-"]',
  sidePage: '[data-test-id="undefined-sidePage"]',  optionWrap: '[data-test-id="undefined-switchTemplateContainer"]',
  // диалог «Выход без сохранения» — появляется при «Отмена», если в панели были изменения
  confirmLeave: '[data-test-id="undefined-actionBarDialog-actionBarPrimaryButton"]', // «Выйти без сохранения»
  footerPrimary: '[data-test-id="undefined-footerSidePage-actionBarPrimaryButton"]',
  footerSecondary: '[data-test-id="undefined-footerSidePage-actionBarSecondaryButton"]',
};
// Порядок вариантов внутри одной группы (проверен на живой странице): он же — порядок
// radio в панели. Единственный источник правды: размер группы и индексы берутся отсюда.
const OPTS = ['Почти никогда', 'Редко', 'Часто', 'Почти всегда', 'Затрудняюсь ответить'];
const GROUP_SIZE = OPTS.length;

// Число ПОЛНЫХ групп по количеству обёрток вариантов (неполный хвост — не группа).
function groupCount(wraps) { return Math.floor(wraps / GROUP_SIZE); }

// ---------------------------------------------------------------- лог
function stamp() { return new Date().toISOString(); }
function log(ev) {
  const line = JSON.stringify(Object.assign({ t: stamp() }, ev));
  fs.appendFileSync(PROGRESS, line + '\n');
  console.log(line);
}
function errlog(msg) {
  fs.appendFileSync(ERRLOG, stamp() + '  ' + msg + '\n');
  console.error(msg);
}

// Возобновление: пары (журнал|ученик), уже доведённые до финала.
// 'dry_run' — финал только в dry-режиме: репетиция не должна «отравлять»
// возобновление боевого прогона (боевой прогон после --dry-run обязан работать).
// 'save_disabled' из FINAL убран: такой исход мог означать и «форма не приняла
// выбор» (Осянина в бою), поэтому этих учеников следующий прогон перечитывает.
// 'no_button' убран сюда же: на медленных машинах кнопка «Оценить/Повторно»
// рисуется после серверного запроса и может не поспеть даже с нашими перепробами —
// ложный no_button не должен навсегда «закрывать» ученика, следующий прогон
// перечитает его (легитимный no_button перечитывается всегда — осознанная плата).
const FINAL = new Set(['saved', 'already_done', 'dry_run', 'skipped_done']);
function loadDone(progressFile, isDryRun) {
  const done = new Set();
  if (!fs.existsSync(progressFile)) return done;
  for (const line of fs.readFileSync(progressFile, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o.journalId || !o.studentKey) continue;
    const key = o.journalId + '|' + o.studentKey;
    if (o.event === 'start') done.delete(key);          // был начат, не завершён -> повторим
    else if (FINAL.has(o.event) && !(o.event === 'dry_run' && !isDryRun)) done.add(key);
  }
  return done;
}

// ---------------------------------------------------------------- мелкие действия
async function dismissCookie(page) {
  try {
    const b = page.locator('button:has-text("Хорошо")');
    if (await b.count() && await b.first().isVisible().catch(() => false)) {
      await b.first().click({ timeout: 2000 });
    }
  } catch { /* не критично */ }
}

// Активная панель оценки = ВИДИМЫЙ sidePage. После закрытия в DOM может оставаться
// скрытая копия панели предыдущего ученика (перерисовка сервера) — из неё нельзя
// читать состояние и в неё нельзя кликать: это рождало ложные 'already_done'.
function sidePanel(page) { return page.locator(SEL.sidePage + ':visible'); }

async function cardOpen(page) {
  return page.evaluate(() => /Информация об учащемся/.test(document.body.innerText));
}

// ---------------------------------------------------------------- клик по ученику
// Экранирование символов имени для значения в CSS-атрибутных кавычках (span[title="..."]).
function attrEsc(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/'/g, "\\'");
}

// Локатор кликабельного имени ученика. При наличии ID привязан к ЕГО строке таблицы
// (tr, содержащий data-test-id="studentCellInfoComments-<id>") — клик не уйдёт в
// однофамильца из другой строки; форма tr:has(...) работает независимо от того,
// лежит ли span имени внутри маркера или рядом с ним. Без ID — фолбэк по title.
function studentLocator(page, student) {
  const title = attrEsc(student.name);
  if (student.id) {
    return page.locator(`tr:has([data-test-id="studentCellInfoComments-${student.id}"]) span[title="${title}"]`);
  }
  return page.locator(`span[title="${title}"]`);
}

// Закрыть карточку ученика. Escape карточку НЕ закрывает (проверено на живой странице);
// работает повторный клик по тому же имени — он работает как тогглер.
// Раньше здесь был сон 150 мс — на медленных машинах карточка не успевала закрыться,
// и следующий клик уходил в старый UI. Теперь проверяем фактическое закрытие
// (признак cardOpen пропадает) до ~3 с; не закрылась — предупреждаем в errors.log.
async function waitCardClosed(page, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (!(await cardOpen(page).catch(() => false))) return true;
    if (Date.now() > deadline) return false;
    await page.waitForTimeout(300);
  }
}

async function closeCard(page, student) {
  if (!(await cardOpen(page).catch(() => false))) return true;
  await studentLocator(page, student).first().click({ timeout: 5000 }).catch(() => {});
  const closed = await waitCardClosed(page, 3000);
  if (!closed) errlog('карточка ученика "' + student.name + '" не закрылась после клика по имени — возможны сбои дальше');
  return closed;
}

// Смерть страницы (закрыли вкладку / упал браузер) = немедленная остановка прогона:
// бросаем отсюда — ошибка уйдёт в верхний catch -> один 'fatal' и exit 1,
// а не по событию 'error' на каждого ученика.
function ensurePageAlive(page) {
  if (page.isClosed()) throw new Error('страница закрыта — прогон остановлен');
}

async function shot(page, tag) {
  try {
    fs.mkdirSync(SHOTS, { recursive: true });
    const f = path.join(SHOTS, tag.replace(/[^\w\-.\u0400-\u04FF ]/g, '_') + '.png');
    await page.screenshot({ path: f });
    return f;
  } catch { return null; }
}

// Чистый предикат: по тексту страницы распознать экран входа МЭШ. Сессия в профиле
// имеет срок жизни: истёкшая тихо редиректит журнальную страницу на «Вход», и без
// этого recognania скрипт молча смотрел бы на чужую страницу все 60 секунд таймаута.
// Признаки взяты с реального экрана входа (скрин err_fatal): кнопка «Войти» и ссылка
// «Как получить доступ?» — на журнальных страницах такой пары нет.
function loginPageDetected(text) {
  const t = String(text == null ? '' : text);
  return /Войти/.test(t) && /Как получить доступ/.test(t);
}

// Чистый формат машинного списка журналов для GUI (режим --list-journals):
// ровно JSON-массив {id, name}; посторонние поля вывода collectJournals не просачиваются.
function formatJournalsJson(list) {
  return JSON.stringify(list.map((j) => ({ id: j.id, name: j.name })));
}

// Ждём входа УЧИТЕЛЯ в открытом окне (режим --list-journals): окно принадлежит
// человеку — вход в МЭШ долгий (Госуслуги, СМС, капчи). Выход: либо на странице
// появился журнал (вход прошёл), либо учитель сам закрыл окно (оцениваем по
// погибшей page). Никакого нашего таймаута здесь нет намеренно.
async function waitTeacherLogin(page) {
  for (;;) {
    let txt;
    try { txt = await page.evaluate(() => document.body.innerText); }
    catch { throw new Error('окно входа закрыто, вход не завершён — нажмите «Обновить список», когда будете готовы'); }
    if (!loginPageDetected(txt)) {
      try {
        if (!/study-process\/journal\/my/.test(page.url())) {
          await page.goto(CFG.startUrl, { timeout: CFG.navTimeoutMs });
        }
        await page.waitForSelector('a[href*="study-process/journal/my/"]', { state: 'visible', timeout: 10000 });
        return;
      } catch {}
    }
    try { await page.waitForTimeout(2000); }
    catch { throw new Error('окно входа закрыто, вход не завершён — нажмите «Обновить список», когда будете готовы'); }
  }
}

// ---------------------------------------------------------------- сбор журналов
// Открывает /journal/my, заходит в первый попавшийся журнал, раскрывает выпадающий
// список журналов и читает их все (ID журнала зашит в data-test-id пункта).
// keepLoginWindow=true (режим --list-journals для GUI): при экране входа окно НЕ
// закрывается — ждём, пока учитель войдёт сам или закроет окно сам.
async function collectJournals(page, keepLoginWindow) {
  await page.goto(CFG.startUrl, { timeout: CFG.navTimeoutMs });
  await dismissCookie(page);

  // Страница /journal/my — это СПИСОК ПАРАЛЛЕЛЕЙ: ссылки на журналы появляются только
  // после раскрытия параллели (проверено живым прогоном). Раскрываем первую — она есть
  // у любого учителя; карточки журналов — ссылки /journal/my/<ID>.
  const firstLink = page.locator('a[href*="study-process/journal/my/"]').first();
  try {
    await firstLink.waitFor({ state: 'visible', timeout: 8000 });
  } catch {
    if (loginPageDetected(await page.evaluate(() => document.body.innerText).catch(() => ''))) {
      if (keepLoginWindow) { await waitTeacherLogin(page); }
      else throw new Error('МЭШ просит вход — сессия в профиле истекла. Запустите заново первый-вход-в-школу.bat (один раз, вход в открывшемся окне), затем повторите прогон');
    } else {
      const par = page.locator(SEL.classListSection).first();
      await par.waitFor({ state: 'visible', timeout: CFG.navTimeoutMs });
      await par.click();
      await firstLink.waitFor({ state: 'visible', timeout: CFG.navTimeoutMs });
    }
  }
  await firstLink.click();
  await page.waitForSelector(SEL.journalSelect, { timeout: CFG.navTimeoutMs });

  await page.locator(SEL.journalSelect).click();
  const items = page.locator(SEL.journalItem);
  await items.first().waitFor({ state: 'visible', timeout: 8000 });

  const list = [];
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const el = items.nth(i);
    const dt = (await el.getAttribute('data-test-id')) || '';
    const m = dt.match(/leftControlHeadSelectGroup-(\d+)-listItemBox/);
    const name = norm(await el.textContent());
    if (!m) { log({ event: 'journal_item_skipped', dataTestId: dt, name }); continue; }
    list.push({ id: m[1], name });
  }
  await page.keyboard.press('Escape');
  return list;
}

// ---------------------------------------------------------------- список учеников журнала
// Реальный DOM строки: td > div... > [data-test-id="studentCellInfoComments-<ID>"]
// и <span title="Фамилия Имя"> (именно span кликабелен, cursor:pointer).
async function collectStudents(page) {
  return page.evaluate((markerSel) => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const out = [];
    const seen = new Set();
    for (const row of document.querySelectorAll('table tr')) {
      const cell = row.querySelector('td');
      if (!cell) continue;
      const marker = cell.querySelector(markerSel);
      if (!marker) continue;
      const m = (marker.getAttribute('data-test-id') || '').match(/studentCellInfoComments-(\d+)/);
      const titled = [...cell.querySelectorAll('span[title]')]
        .map((s) => norm(s.getAttribute('title')))
        .filter(Boolean);
      const name = titled.find((t) => /[А-ЯЁа-яё]/.test(t)) || '';
      if (!name) continue;
      const id = m ? m[1] : null;
      const key = (id || name) + '|' + name;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ id, name });
    }
    return out;
  }, SEL.studentMarker);
}

// ---------------------------------------------------------------- один ученик
// Возвращает 'assess' | 'reassess' | 'no_button'
//
// Раньше здесь жёстко ждали кнопку 8 секунд и сдавались. Кнопка «Оценить/Повторо
// оценить учебные умения» рисуется только после серверного запроса статуса, поэтому
// на медленных машинах и плохой сети она не успевала: «окно видно, а скрипт ждёт
// весь таймаут». Теперь требуем и перепроверяем по стадиям; решение принимает
// чистая cardRetryDecision (тестируется без браузера), DOM — лишь обвязка.
function cardRetryDecision({ cardSeen, buttonFound, clickRetried, recycled }) {
  if (buttonFound) return 'proceed';
  if (!cardSeen) return clickRetried ? 'no_card' : 'reclick';
  return recycled ? 'no_button' : 'recycle';
}

// Открылась ли сама карточка (текстовый признак «Информация об учащемся»,
// это НЕ кнопка — кнопка домонтируется позже).
async function waitCardOpen(page) {
  const deadline = Date.now() + CFG.actionTimeoutMs;
  for (;;) {
    if (await cardOpen(page).catch(() => false)) return true;
    if (Date.now() > deadline) return false;
    await page.waitForTimeout(300);
  }
}

async function firstVisible(locators) {
  for (const l of locators) {
    if (await l.first().isVisible().catch(() => false)) return l.first();
  }
  return null;
}

// Дождаться кнопки оценки в ОТКРЫТОЙ карточке и нажать её. Возвращает
// 'assess' | 'reassess' | null (не бросает). Ждём CFG.actionTimeoutMs, НЕ 8 с:
// это ожидание ответа сервера, а не анимации.
// ВАЖНО: getByRole по умолчанию сопоставляет имя как ПОДСТРОКУ, поэтому
// «Оценить учебные умения» совпало бы и с «Повторно оценить учебные умения».
// Для неоценённого ученика текст ровно «Оценить учебные умения» -> exact: true.
// Запасные ТЕКСТОВЫЕ локаторы не зависят от точного доступного имени — это случай
// «кнопку вижу, а локатор её не находит» (наблюдалось в бою). «Повторно» проверяется
// первым, чтобы не перепутать с «Оценить».
async function findAssessButton(page) {
  const assessRole = page.getByRole('button', { name: 'Оценить учебные умения', exact: true });
  const reassessRole = page.getByRole('button', { name: /Повторно оценить учебные умения/ });
  const reassessText = page.locator('button', { hasText: /повторно оценить учебные умения/i });
  const assessText = page.locator('button', { hasText: /оценить учебные умения/i });
  let seen = false;
  try {
    await Promise.race([
      reassessRole.first().waitFor({ state: 'visible', timeout: CFG.actionTimeoutMs }),
      assessRole.first().waitFor({ state: 'visible', timeout: CFG.actionTimeoutMs }),
    ]);
    seen = true;
  } catch { /* ролевые кнопки не появились — пробуем текстовые */ }
  if (!seen) {
    try {
      await Promise.race([
        reassessText.first().waitFor({ state: 'visible', timeout: 3000 }),
        assessText.first().waitFor({ state: 'visible', timeout: 3000 }),
      ]);
    } catch { return null; }
  }
  const reassess = await firstVisible([reassessRole, reassessText]);
  if (reassess) { await reassess.click(); return 'reassess'; }
  const assess = await firstVisible([assessRole, assessText]);
  if (assess) { await assess.click(); return 'assess'; }
  return null;
}

async function openStudentCard(page, student) {
  const name = studentLocator(page, student);
  await name.first().click({ timeout: CFG.actionTimeoutMs });
  let cardSeen = await waitCardOpen(page);
  let kind = cardSeen ? await findAssessButton(page) : null;
  let clickRetried = false, recycled = false;
  for (;;) {
    const step = cardRetryDecision({ cardSeen, buttonFound: kind !== null, clickRetried, recycled });
    if (step === 'proceed') return kind;
    if (step === 'no_card' || step === 'no_button') {
      // no_button становится доказательным: скриншот + стадия в errors.log — чем
      // именно он был («карточка не открылась» или «кнопка не дождались») видно только так.
      const stage = step === 'no_card'
        ? 'карточка не открылась после клика по имени'
        : 'карточка открыта, но кнопки оценки нет (переклик и полный ре-цикл не помогли)';
      const f = await shot(page, 'no_button_' + student.name);
      errlog('ученик "' + student.name + '": ' + stage + (f ? ' | скрин: ' + f : ''));
      if (cardSeen) await closeCard(page, student); // карточку за собой закрываем всегда
      return 'no_button';
    }
    if (step === 'reclick') {
      // Карточка могла схлопнуться сразу после открытия (скролл таблицы перед кликом,
      // край строки) — кликаем имя ещё один раз.
      clickRetried = true;
      await name.first().click({ timeout: CFG.actionTimeoutMs }).catch(() => {});
    } else if (step === 'recycle') {
      // Полный ре-цикл: закрыть (с проверкой закрытия) и открыть заново — это заново
      // запускает серверный запрос статуса, который не дождался в первый раз.
      recycled = true;
      await closeCard(page, student);
      await name.first().click({ timeout: CFG.actionTimeoutMs }).catch(() => {});
    }
    cardSeen = await waitCardOpen(page);
    kind = cardSeen ? await findAssessButton(page) : null;
  }
}

// Панель может открыться в режиме просмотра (уже оценено) — перевести в редактирование.
// При «Повторно оценить…» панель сразу в режиме редактирования, но содержимое
// дорендеряется с задержкой: сначала коротко ждём радио, и только если их нет —
// это режим просмотра (тогда переводит первичная кнопка).
async function ensureEditMode(page) {
  const side = sidePanel(page);
  await side.waitFor({ state: 'visible', timeout: CFG.actionTimeoutMs });
  const radios = side.locator('input[type="radio"]');
  try {
    await radios.first().waitFor({ state: 'attached', timeout: 5000 });
  } catch {
    await side.locator(SEL.footerPrimary).waitFor({ state: 'visible', timeout: 5000 });
    await side.locator(SEL.footerPrimary).click();
    await radios.first().waitFor({ state: 'attached', timeout: CFG.actionTimeoutMs });
  }
}

// Сколько групп в ВИДИМОЙ панели и в скольких уже стоит целевой ответ.
async function readPanelState(page) {
  return page.evaluate(({ sel, groupSize, targetIdx }) => {
    const side = [...document.querySelectorAll(sel)].find((el) => el.offsetWidth || el.offsetHeight) || null;
    if (!side) return { groups: 0, targetChecked: 0 };
    const wraps = [...side.querySelectorAll('[data-test-id="undefined-switchTemplateContainer"]')];
    const groups = Math.floor(wraps.length / groupSize);
    let targetChecked = 0;
    for (let g = 0; g < groups; g++) {
      const w = wraps[g * groupSize + targetIdx];
      const inp = w && w.querySelector('input[type="radio"]');
      if (inp && inp.checked) targetChecked++;
    }
    return { groups, targetChecked };
  }, { sel: SEL.sidePage, groupSize: GROUP_SIZE, targetIdx: OPTS.indexOf(TARGET_ANSWER) });
}

// Значения в панели (в т.ч. предзаполнение сохранённого) дорендериваются с
// задержкой: перечитываем, пока показания двух ПОДРЯД чтений не совпадут
// (интервал 700 мс — короткое окно давало чтение «недозрелой» предзаполненной
// панели, и уже оценённые ученики казались неоценёнными).
async function readPanelStateSettled(page) {
  let st = await readPanelState(page);
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(700);
    const st2 = await readPanelState(page);
    if (st2.groups === st.groups && st2.targetChecked === st.targetChecked) return st2;
    st = st2;
  }
  return st;
}

// Выставить целевой ответ во всех группах.
// ВАЖНО: сам input[type=radio] кликнуть нельзя — он перекрыт span'ом
// ("intercepts pointer events"), кликаем по обёртке варианта.
// Клик по НЕ перерисованной панели может «не прижиться» (наблюдалось в бою):
// поэтому после прохода проверяем состояние radio прямо в DOM и досжимаем
// пропущенные группы один раз; если и не помогло — поднимаем ошибку вслух.
async function setAllTarget(page) {
  const idx = OPTS.indexOf(TARGET_ANSWER);
  const wraps = () => sidePanel(page).locator(SEL.optionWrap);
  const groups = groupCount(await wraps().count());
  const clickGroup = async (g) => {
    await wraps().nth(g * GROUP_SIZE + idx).click({ timeout: CFG.actionTimeoutMs });
    await page.waitForTimeout(CFG.slowMoMs);
  };
  const isChecked = async (g) =>
    wraps().nth(g * GROUP_SIZE + idx).evaluate((el) => {
      const i = el.querySelector('input[type=radio]');
      return !!(i && i.checked);
    }).catch(() => false);
  for (let g = 0; g < groups; g++) await clickGroup(g);
  let missed = 0;
  for (let g = 0; g < groups; g++) if (!(await isChecked(g))) missed++;
  if (missed) {
    errlog(`выбор не применился в ${missed} группах — переклёвываю`);
    for (let g = 0; g < groups; g++) if (!(await isChecked(g))) await clickGroup(g);
    missed = 0;
    for (let g = 0; g < groups; g++) if (!(await isChecked(g))) missed++;
    if (missed) throw new Error(`выбор не применился в ${missed} группах — панель не обновилась`);
  }
  return groups;
}

// Панель оценки могла закрыться с задержкой (сервер перерисовывает её после
// сохранения). К следующему ученику идём только когда панели реально нет в DOM:
// её слои (Popper/tooltip) перехватывают клики по таблице.
async function waitPanelClosed(page) {
  await sidePanel(page).first().waitFor({ state: 'detached', timeout: CFG.actionTimeoutMs }).catch(() => {});
}

// Сохранить панель. Настоящий признак, что форма ПРИНЯЛА выбор, — активность
// кнопки «Сохранить» (отмеченные radio в DOM не гарантируют этого: в бою у части
// учеников radio были отмечены, кнопка не активировалась, и ничего не сохранилось).
// Поэтому ждём активации кнопки; если за отведённое время она так и не активна —
// возвращаем false, вызывающий перепроверит ученика целиком.
async function savePanel(page) {
  const side = sidePanel(page);
  const save = side.locator('button:has-text("Сохранить")');
  await save.waitFor({ state: 'visible', timeout: 5000 });
  const t0 = Date.now();
  while (await save.isDisabled().catch(() => true)) {
    if (Date.now() - t0 > CFG.actionTimeoutMs) return false; // форма не приняла изменения
    await page.waitForTimeout(300);
  }
  await save.click();
  // Ждём ОТВЕТ СЕРВЕРА: в режиме редактирования кнопки «Закрыть» нет — она появляется
  // только на перечерисованной после сохранения панели. Ждём сколько нужно.
  const close = side.locator(SEL.footerSecondary);
  await close.waitFor({ state: 'visible', timeout: CFG.actionTimeoutMs });
  await close.click();                        // «Закрыть»
  await waitPanelClosed(page);                // и только потом — к следующему ученику
  return true;
}

async function cancelPanel(page) {
  const side = sidePanel(page);
  const cancel = side.locator('button:has-text("Отмена")');
  if (await cancel.count()) await cancel.click().catch(() => {});
  // Если в панели были изменения, «Отмена» вызывает диалог «Выход без сохранения»
  // (проверено на живой странице) — его надо подтвердить, иначе он блокирует все
  // клики дальше. Без изменений панель закрывается сразу и диалога нет: гонка
  // «диалог виден» против «панель закрылась» выбирает нужное без лишнего ожидания.
  const leave = page.locator(SEL.confirmLeave);
  const gotDialog = await Promise.race([
    leave.first().waitFor({ state: 'visible', timeout: 2500 }).then(() => true),
    side.waitFor({ state: 'detached', timeout: 2500 }).then(() => false),
  ]).catch(() => false);
  if (gotDialog) await leave.first().click().catch(() => {});
  const close = side.locator(SEL.footerSecondary);
  if (await close.count() && await close.isVisible().catch(() => false)) await close.click().catch(() => {});
  await waitPanelClosed(page);
}

async function processStudent(page, journal, student, done) {
  ensurePageAlive(page);
  const skey = student.id || student.name;
  const base = { journalId: journal.id, journalName: journal.name, student: student.name, studentKey: skey };
  if (done.has(journal.id + '|' + skey)) { log(Object.assign({ event: 'skipped_done' }, base)); return; }

  log(Object.assign({ event: 'start' }, base));
  try {
    // Страж: перед началом работы над учеником панели оценки быть не должно —
    // её слои перехватывают клики по таблице (наблюдалось в бою).
    if (await sidePanel(page).first().isVisible().catch(() => false)) {
      errlog('панель оценки осталась открытой перед учеником ' + student.name + ' — закрываю');
      await cancelPanel(page).catch(() => {});
    }
    const kind = await openStudentCard(page, student);
    if (kind === 'no_button') { log(Object.assign({ event: 'no_button' }, base)); return; }

    await ensureEditMode(page);
    const st = await readPanelStateSettled(page);

    if (st.groups > 0 && st.targetChecked === st.groups) {
      await cancelPanel(page);
      await closeCard(page, student);
      log(Object.assign({ event: DRY_RUN ? 'dry_run' : 'already_done', groups: st.groups }, base));
      return;
    }

    let groups = await setAllTarget(page);
    if (DRY_RUN) {
      await cancelPanel(page);
      await closeCard(page, student);
      log(Object.assign({ event: 'dry_run', groups }, base));
      return;
    }

    let saved = await savePanel(page);
    if (!saved) {
      // Кнопка не активировалась при выставленных ответах — панель, скорее всего,
      // «не живая» (React не принял клики). Один полный ре-цикл: закрыть всё и
      // открыть карточку заново, выставить и сохранить ещё раз.
      errlog('«Сохранить» не активировалась у ' + student.name + ' — перепроверяю карточку заново');
      await cancelPanel(page).catch(() => {});
      await closeCard(page, student);
      await page.waitForTimeout(1000);
      const kind2 = await openStudentCard(page, student);
      if (kind2 === 'no_button') { log(Object.assign({ event: 'no_button' }, base)); return; }
      await ensureEditMode(page);
      const st2 = await readPanelStateSettled(page);
      if (st2.groups > 0 && st2.targetChecked === st2.groups) {
        await cancelPanel(page);
        await closeCard(page, student);
        log(Object.assign({ event: 'already_done', groups: st2.groups }, base));
        return;
      }
      groups = await setAllTarget(page);
      saved = await savePanel(page);
      if (!saved) throw new Error('«Сохранить» не активировалась дважды — форма не приняла выбор (ученик будет повторён в следующем прогоне)');
    }
    await closeCard(page, student);
    log(Object.assign({ event: 'saved', groups }, base));
  } catch (e) {
    const f = await shot(page, `err_${journal.id}_${student.name}`);
    errlog(`ученик ${student.name} (журнал ${journal.name}): ${e.message}${f ? ' | скрин: ' + f : ''}`);
    log(Object.assign({ event: 'error', error: String(e.message).slice(0, 300) }, base));
    await cancelPanel(page).catch(() => {});
    await closeCard(page, student);
  }
}

// ---------------------------------------------------------------- CLI-фильтры (--journal / --student)
// Чистые функции: по ним runAll решает, какие журналы и ученики обрабатывать.
function matchJournals(journals, query) {
  const q = String(query).trim();
  if (/^\d+$/.test(q)) return journals.filter((j) => j.id === q);   // числовой query — точный ID
  const low = q.toLowerCase();
  return journals.filter((j) => j.name.toLowerCase().includes(low)); // иначе — подстрока имени
}

function matchStudents(students, name) {
  const want = norm(name);
  return students.filter((s) => norm(s.name) === want);              // только точное совпадение имени
}

// ---------------------------------------------------------------- загрузка страницы журнала
// Пустой журнал (в классе нет учеников) раньше вешал прогон: ожидание маркера
// ученика не истекало никогда, а таймаут уносил весь прогон в fatal. Решение
// принимает чистая функция (тестируется без браузера):
//   маркер есть                -> 'ok'    — обычный путь;
//   маркера нет, страница загружена -> 'empty' — пустой класс: журнал считается завершённым;
//   маркера нет и страницы нет -> 'broken' — настоящий сбой, должен быть громким.
// «Страница загружена» доказываем выпадающим списком журналов: он есть на любой
// загруженной странице журнала (тем же признаком пользуемся в collectJournals).
function journalLoadOutcome(markerSeen, pageLoaded) {
  if (markerSeen) return 'ok';
  return pageLoaded ? 'empty' : 'broken';
}

// Ждёт таблицу учеников ONE пробом (CFG.actionTimeoutMs, не navTimeoutMs); ошибка
// не бросается — результат решает вызывающий вместе с journalLoadOutcome.
async function waitForStudentMarker(page) {
  try {
    await page.waitForSelector(SEL.studentMarker, { timeout: CFG.actionTimeoutMs });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- основная часть
// Вынесена в функцию, чтобы ранний выход закрывал браузер (return, а не process.exit).
async function runAll(page, done) {
  let journals = await collectJournals(page);
  log({ event: 'journals_found', count: journals.length, list: journals.map((j) => j.id + ' ' + j.name) });

  if (ONLY_JOURNAL) {
    journals = matchJournals(journals, ONLY_JOURNAL);
    if (journals.length === 0) {
      log({ event: 'journal_not_found', query: ONLY_JOURNAL });
      console.log('Журнал не найден — ничего не делаю.');
      return;
    }
  }

  for (const j of journals) {
    ensurePageAlive(page);
    log({ journalId: j.id, journalName: j.name, event: 'journal_start' });
    await page.goto(`${CFG.startUrl}/${j.id}`, { timeout: CFG.navTimeoutMs });
    await dismissCookie(page);
    let markerSeen = await waitForStudentMarker(page);
    if (!markerSeen) {
      // Пустой класс или просто очень медленная машина? Сначала докажем, что страница
      // журнала вообще загрузилась: любая загруженная страница журнала содержит
      // выпадающий список журналов (тем же признаком мы пользуемся в collectJournals).
      const pageLoaded = await page.locator(SEL.journalSelect).first().isVisible().catch(() => false);
      if (pageLoaded) {
        markerSeen = await waitForStudentMarker(page); // второй проб — защита от медленных машин
      }
      const outcome = journalLoadOutcome(markerSeen, pageLoaded);
      if (outcome === 'empty') {
        log({ journalId: j.id, journalName: j.name, event: 'journal_empty' });
        errlog('Журнал "' + j.name + '" (' + j.id + ') не содержит учеников — считаем завершённым, переходим к следующему.');
        log({ journalId: j.id, journalName: j.name, event: 'journal_done' });
        continue;
      }
      if (outcome === 'broken') {
        // Страница не загрузилась — это настоящий сбой, тихо пропускать нельзя.
        throw new Error('страница журнала "' + j.name + '" (' + j.id + ') не загрузилась: нет ни таблицы учеников, ни списка журналов');
      }
    }

    let students = await collectStudents(page);
    const totalCollected = students.length; // вся таблица — чтобы видно было, не прячет ли её страница

    if (ONLY_JOURNAL && ONLY_STUDENT) {
      students = matchStudents(students, ONLY_STUDENT);
      if (students.length === 0) {
        // Подстрока --journal могла совпасть с несколькими журналами: этот просто пропускаем,
        // идём к следующему совпавшему журналу.
        log({ journalId: j.id, journalName: j.name, event: 'student_not_found', query: ONLY_STUDENT });
        console.log('Ученик не найден в журнале — пропускаю этот журнал.');
        continue;
      }
    }
    log({ journalId: j.id, journalName: j.name, event: 'students_found', count: students.length, all: totalCollected });

    for (const s of students) {
      await processStudent(page, j, s, done);
      await page.waitForTimeout(CFG.slowMoMs);
    }
    log({ journalId: j.id, journalName: j.name, event: 'journal_done' });
  }
}

// ---------------------------------------------------------------- запуск
async function main() {
  // Режим для батников: напечатать найденный путь к Chrome (первый-вход-в-школу.bat
  // запускает именно его). Один источник правды для скрипта и батника.
  if (argv.includes('--chrome-path')) {
    const c = findChrome({ chromePath: CFG.chromePath });
    if (c) { console.log(c); process.exit(0); }
    errlog('Chrome не найден автоматически. Установите Google Chrome или укажите путь к chrome.exe в поле "chromePath" файла school-config.json.');
    process.exit(2);
  }
  // Режим для GUI: машинно-читаемый список всех журналов учителя — ровно одна строка
  // JSON в stdout (страница не знает ни про HTML, ни про селекторы). Тот же класс
  // раннего режима, что --chrome-path; при истёкшей сессии collectJournals сам
  // бросает понятную ошибку «МЭШ просит вход…».
  if (argv.includes('--list-journals')) {
    const chromeExe = findChrome({ chromePath: CFG.chromePath });
    if (!chromeExe) {
      errlog('Chrome не найден автоматически (проверены: chromePath из конфига, реестр Windows App Paths, стандартные каталоги). Установите Google Chrome.');
      process.exit(2);
    }
    let ctx = null;
    try {
      ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
        executablePath: chromeExe,
        headless: false,
        chromiumSandbox: true, // без этого Playwright передаёт Chrome --no-sandbox и окно показывает предупреждение
        args: ['--profile-directory=' + CFG.profileDirectory],
      });
      const page = ctx.pages()[0] || (await ctx.newPage());
      page.setDefaultTimeout(CFG.actionTimeoutMs);
      page.setDefaultNavigationTimeout(CFG.navTimeoutMs);
      const list = await collectJournals(page, true);
      await ctx.close();
      ctx = null;
      console.log(formatJournalsJson(list));
      process.exit(0);
    } catch (e) {
      if (ctx) await ctx.close().catch(() => {});
      errlog('не удалось получить список журналов: ' + e.message);
      process.exit(1);
    }
  }
  if (ONLY_STUDENT && !ONLY_JOURNAL) {
    errlog('--student имеет смысл только вместе с --journal');
    process.exit(2);
  }
  if (!OPTS.includes(TARGET_ANSWER)) {
    errlog('targetAnswer "' + TARGET_ANSWER + '" недопустим; можно: ' + OPTS.join(', '));
    process.exit(2);
  }
  if (isDefaultChromeUserDataDir(USER_DATA_DIR)) {
    errlog('userDataDir в school-config.json — дефолтный каталог Chrome ("User Data"). С Chrome 136 его автоматизировать нельзя: окно откроется, но управлять им не получится. Укажите в school-config.json отдельную папку (например, chrome-automation-profile в этой папке) и profileDirectory "Default"; первый вход в school.mos.ru — файл первый-вход-в-школу.bat.');
    process.exit(2);
  }
  const chromeExe = findChrome({ chromePath: CFG.chromePath });
  if (!chromeExe) {
    errlog('Chrome не найден автоматически (проверены: chromePath из конфига, реестр Windows App Paths, Program Files, Program Files (x86), LocalAppData). Установите Google Chrome или укажите путь к chrome.exe в поле "chromePath" файла school-config.json.');
    process.exit(2);
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const done = loadDone(PROGRESS, DRY_RUN);

  log({ event: 'run_start', dryRun: DRY_RUN, onlyJournal: ONLY_JOURNAL, onlyStudent: ONLY_STUDENT, target: TARGET_ANSWER });

  let ctx = null;
  let exitCode = 0;
  try {
    ctx = await chromium.launchPersistentContext(USER_DATA_DIR, {
      executablePath: chromeExe,
      headless: false,
      chromiumSandbox: true, // без этого Playwright передаёт Chrome --no-sandbox и окно показывает предупреждение
      args: ['--profile-directory=' + CFG.profileDirectory],
    });
    const page = ctx.pages()[0] || (await ctx.newPage());
    page.setDefaultTimeout(CFG.actionTimeoutMs);
    page.setDefaultNavigationTimeout(CFG.navTimeoutMs);

    await runAll(page, done);
  } catch (e) {
    if (ctx) {
      const p = ctx.pages()[0];
      const f = p ? await shot(p, 'err_fatal') : null;
      errlog('фатальная ошибка: ' + e.message + (f ? ' | скрин: ' + f : ''));
    } else {
      errlog('фатальная ошибка (браузер не поднят — возможно, Chrome с этим профилем открыт): ' + e.message);
    }
    log({ event: 'fatal', error: String(e.message).slice(0, 500) });
    exitCode = 1;
  } finally {
    log({ event: 'run_end', code: exitCode });
    if (ctx) await ctx.close().catch(() => {});
  }
  process.exit(exitCode);
}

// Чистая логика — наружу для тестов; сам прогон стартует только при прямом запуске файла.
module.exports = { loadDone, matchJournals, matchStudents, OPTS, GROUP_SIZE, groupCount, attrEsc, studentLocator, ensurePageAlive, isDefaultChromeUserDataDir, resolveUserDataDir, parseRegQueryValue, findChrome, parseJournalFilterFile, journalLoadOutcome, cardRetryDecision, loginPageDetected, formatJournalsJson };
if (require.main === module) main();
