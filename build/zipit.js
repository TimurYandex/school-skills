/*
 * build/zipit.js — минимальный ZIP-архиватор без зависимостей (только Node builtins).
 *
 * Зачем: Compress-Archive в Windows PowerShell 5.1 НЕ ставит ZIP флаг UTF-8 для
 * имён (проверено на собранном архиве), а русские имена (запуск.bat,
 * ИНСТРУКЦИЯ.txt) без него сторонние распаковщики показывают кракозябрами.
 * tar.exe на Windows тоже флаг не ставит. Этот writer ставит флаг 0x800 всегда
 * и пишет пути через '/' — как требует стандарт.
 *
 * Запуск: node build/zipit.js <выход.zip> <каталог-источник>
 * В архив кладётся ВСЁ содержимое каталога-источника (без его имени в путях).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// CRC-32 (таблица полинома 0xEDB88320) — по стандарту ZIP.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// DOS date/time — единственный формат времени в ZIP (берём из mtime файла).
function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | ((d.getSeconds() / 2) | 0),
    date: (((d.getFullYear() - 1980) & 0x7F) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function walk(dir, rel, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const r = rel ? rel + '/' + name : name;
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, r, out);
    else out.push({ name: r, full });
  }
}

function buildZip(outZip, srcDir) {
  const files = [];
  walk(srcDir, '', files);

  const localParts = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const data = fs.readFileSync(f.full);
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(f.name, 'utf8');
    const crc = crc32(data);
    const dt = dosTime(new Date(fs.statSync(f.full).mtime));

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);  // local file header signature
    lh.writeUInt16LE(20, 4);          // version needed
    lh.writeUInt16LE(0x0800, 6);      // flags: язык имён UTF-8 (бит 11)
    lh.writeUInt16LE(8, 8);           // method: deflate
    lh.writeUInt16LE(dt.time, 10);
    lh.writeUInt16LE(dt.date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);  // central directory signature
    ch.writeUInt16LE(20, 4);          // version made by
    ch.writeUInt16LE(20, 6);          // version needed
    ch.writeUInt16LE(0x0800, 8);      // flags: UTF-8
    ch.writeUInt16LE(8, 10);          // method
    ch.writeUInt16LE(dt.time, 12);
    ch.writeUInt16LE(dt.date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(0, 30);          // comment len
    ch.writeUInt32LE(0, 34);          // disk/attrs
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);     // смещение локального заголовка
    central.push(Buffer.concat([ch, nameBuf]));

    offset += lh.length + nameBuf.length + comp.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  fs.writeFileSync(outZip, Buffer.concat(localParts.concat([centralBuf, eocd])));
  return files.length;
}

if (require.main === module) {
  const out = process.argv[2], src = process.argv[3];
  if (!out || !src) { console.error('usage: node zipit.js <out.zip> <src-dir>'); process.exit(2); }
  const n = buildZip(path.resolve(out), path.resolve(src));
  console.log('zipit: ' + out + ' (' + n + ' файлов)');
}
