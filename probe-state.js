'use strict';
// Одноразовый зонд (не для коммита): читает СОХРАНЁННОЕ состояние учеников журнала 9-Б.
// Для каждого: карточка -> «Повторно оценить» (панель предзаполнена сохранённым сервером)
// -> читаем, в скольких группах что стоит -> «Отмена» (без изменений) -> закрыть карточку.
const fs = require('fs');
const { chromium } = require('playwright');
const CFG = JSON.parse(fs.readFileSync('school-config.json', 'utf8').replace(/^\uFEFF/, ''));
const OPTS = ['Почти никогда', 'Редко', 'Часто', 'Почти всегда', 'Затрудняюсь ответить'];

(async () => {
  const ctx = await chromium.launchPersistentContext(CFG.userDataDir, {
    channel: 'chrome', headless: false, args: ['--profile-directory=' + CFG.profileDirectory],
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  page.setDefaultTimeout(15000);
  const JOURNAL_URL = CFG.startUrl + '/12964102';
  const markers = '[data-test-id^="studentCellInfoComments-"]';
  const openJournal = async () => {
    await page.goto(JOURNAL_URL, { timeout: 60000 });
    try {
      await page.waitForSelector(markers, { timeout: 8000 });
    } catch {
      console.log('Нужен вход в school.mos.ru — войдите в открывшемся окне, зонд продолжит сам (до 10 минут).');
      // ждём, пока после входа адрес не вернётся на журнал (путь, а не параметр backUrl)
      for (let i = 0; i < 600; i++) {
        let p = '';
        try { p = new URL(page.url()).pathname; } catch {}
        if (p.includes('/journal/my/')) break;
        await page.waitForTimeout(1000);
      }
      console.log('Вход есть, заново открываю журнал...');
      await page.goto(JOURNAL_URL, { timeout: 60000 });
      await page.waitForSelector(markers, { timeout: 30000 });
    }
  };
  await openJournal();
  try {
    const b = page.locator('button:has-text("Хорошо")');
    if (await b.count() && await b.first().isVisible().catch(() => false)) await b.first().click({ timeout: 2000 });
  } catch {}

  const students = await page.evaluate(() => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const out = [];
    for (const row of document.querySelectorAll('table tr')) {
      const cell = row.querySelector('td');
      if (!cell) continue;
      const marker = cell.querySelector('[data-test-id^="studentCellInfoComments-"]');
      if (!marker) continue;
      const m = (marker.getAttribute('data-test-id') || '').match(/studentCellInfoComments-(\d+)/);
      const titled = [...cell.querySelectorAll('span[title]')].map((s) => norm(s.getAttribute('title'))).filter(Boolean);
      const name = titled.find((t) => /[А-ЯЁа-яё]/.test(t)) || '';
      if (name) out.push({ id: m ? m[1] : null, name });
    }
    return out;
  });

  const readPanel = () => page.evaluate((groupSize) => {
    const side = document.querySelector('[data-test-id="undefined-sidePage"]');
    if (!side) return { present: false, groups: 0, perGroup: [] };
    const wraps = [...side.querySelectorAll('[data-test-id="undefined-switchTemplateContainer"]')];
    const groups = Math.floor(wraps.length / groupSize);
    const perGroup = [];
    for (let g = 0; g < groups; g++) {
      let cur = null;
      for (let k = 0; k < groupSize; k++) {
        const w = wraps[g * groupSize + k];
        const i = w && w.querySelector('input[type=radio]');
        if (i && i.checked) cur = k;
      }
      perGroup.push(cur);
    }
    const hasRadio = !!side.querySelector('input[type=radio]');
    const btns = [...side.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean);
    return { present: true, groups, perGroup, hasRadio, buttons: btns };
  }, OPTS.length);

  for (const name of ['Калабина Александра', 'Осянина Арина', 'Гаевский Юрий']) {
    const s = students.find((x) => x.name === name);
    if (!s) { console.log('== ' + name + ': НЕ НАЙДЕН в таблице'); continue; }
    console.log('== ' + name + ' (id ' + s.id + ')');
    await page.locator(`tr:has([data-test-id="studentCellInfoComments-${s.id}"]) span[title="${s.name}"]`).first().click();
    const assess = page.getByRole('button', { name: 'Оценить учебные умения', exact: true });
    const reassess = page.getByRole('button', { name: /Повторно оценить учебные умения/ });
    let kind = 'no_button';
    try {
      await Promise.race([
        assess.first().waitFor({ state: 'visible', timeout: 8000 }),
        reassess.first().waitFor({ state: 'visible', timeout: 8000 }),
      ]);
    } catch {}
    if (await reassess.count() && await reassess.first().isVisible().catch(() => false)) { kind = 'reassess'; await reassess.first().click(); }
    else if (await assess.count() && await assess.first().isVisible().catch(() => false)) { kind = 'assess'; await assess.first().click(); }
    console.log('   кнопка в карточке: ' + kind);
    await page.locator('[data-test-id="undefined-sidePage"]').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const st = await readPanel();
    if (!st.present) console.log('   панель не появилась');
    else {
      console.log('   групп: ' + st.groups + ', радио в панели: ' + st.hasRadio);
      console.log('   предзаполнение (индекс варианта в группе, null=пусто): ' + JSON.stringify(st.perGroup));
      console.log('   кнопки панели: ' + JSON.stringify(st.buttons));
    }
    const side = page.locator('[data-test-id="undefined-sidePage"]');
    const cancel = side.locator('button:has-text("Отмена")');
    if (await cancel.count()) await cancel.click().catch(() => {});
    await side.first().waitFor({ state: 'detached', timeout: 8000 }).catch(() => {});
    await page.locator(`tr:has([data-test-id="studentCellInfoComments-${s.id}"]) span[title="${s.name}"]`).first().click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(600);
  }
  await ctx.close();
})().catch((e) => { console.error('PROBE FAIL: ' + e.message); process.exit(1); });
