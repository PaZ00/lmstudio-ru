'use strict';
// Сборка единого набора данных для автономного русификатора.
//
// Объединяет все источники переводов в один JSON, чтобы встроить его
// в самодостаточный файл установки.
//
// Использование: node build-data.mjs <workDir> <outFile>
const fs = require('fs');
const path = require('path');

const workDir = process.argv[2];
const outFile = process.argv[3];

function readJson(p) {
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// --- 1. Словарь переводов -----------------------------------------------------
const dict = {};
const DICT_FILES = ['master-dict.json'];
for (const f of DICT_FILES) {
  const d = readJson(path.join(path.dirname(workDir), f)) || readJson(path.join(workDir, f));
  if (!d) { console.log(`нет: ${f}`); continue; }
  let n = 0;
  for (const [en, ru] of Object.entries(d)) {
    if (typeof ru !== 'string' || !ru.trim() || ru === en) continue;
    if (dict[en] === undefined) { dict[en] = ru; n++; }
  }
  console.log(`${f}: +${n}`);
}

// Дополнительные словари из work/.
for (const f of ['dict-final3.json', 'dict-final4.json', 'dict-last.json', 'dict-sidebar.json', 'dict-signin.json', 'dict-updater.json', 'dict-time2.json', 'dict-templates.json', 'dict-settings-tabs.json']) {
  const d = readJson(path.join(workDir, f));
  if (!d) continue;
  let n = 0;
  for (const [en, ru] of Object.entries(d)) {
    if (typeof ru !== 'string' || !ru.trim() || ru === en) continue;
    if (dict[en] === undefined) { dict[en] = ru; n++; }
  }
  if (n) console.log(`${f}: +${n}`);
}
console.log(`словарь: ${Object.keys(dict).length}`);

// --- 2. Блок-лист -------------------------------------------------------------
const blocklist = readJson(path.join(path.dirname(workDir), 'blocklist2.json'))
  || readJson(path.join(workDir, 'blocklist2.json')) || {};
console.log(`блок-лист: ${Object.keys(blocklist).length}`);

// --- 3. Восстановление ключей локализации ------------------------------------
const restore = readJson(path.join(workDir, 'restore-429.json')) || {};
const localeRestore = restore.recovered || {};
console.log(`восстановление ключей: ${Object.keys(localeRestore).length}`);

// --- 4. Модуль shared ---------------------------------------------------------
const localeShared = readJson(path.join(workDir, 'shared-ru.json')) || {};
console.log(`shared: ${Object.keys(localeShared).length}`);

// --- 5. Укороченные подписи ---------------------------------------------------
const shorten = readJson(path.join(workDir, 'shorten-ru.json')) || {};
console.log(`укорочения: ${Object.keys(shorten).length}`);

// --- 6. Точечные строки -------------------------------------------------------
const extraRu = readJson(path.join(workDir, 'extra-ru.json')) || {};
console.log(`доп. ключи локали: ${Object.keys(extraRu).length}`);

const bundle = { dict, blocklist, localeRestore, localeShared, shorten, extraRu };
const json = JSON.stringify(bundle);
fs.writeFileSync(outFile, json);
console.log(`\nвсего данных: ${json.length} символов (${(json.length / 1024).toFixed(0)} КБ)`);
console.log(`записано: ${outFile}`);