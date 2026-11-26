'use strict';
// Сборка автономного русификатора в ОДИН файл со встроенными данными.
//
// Читает шаблон patcher/rusi-lmstudio.js и данные patcher/data.json,
// подставляет данные в секцию DATA и записывает единый исполняемый файл.
//
// Использование: node patcher/bundle-one.cjs <patcherDir> <outFile>
const fs = require('fs');
const path = require('path');

const patcherDir = process.argv[2];
const outFile = process.argv[3];

const templatePath = path.join(patcherDir, 'rusi-lmstudio.js');
const dataPath = path.join(patcherDir, 'data.json');

let tpl = fs.readFileSync(templatePath, 'utf8');
const data = fs.readFileSync(dataPath, 'utf8');

// Проверяем, что данные — валидный JSON.
let parsed;
try { parsed = JSON.parse(data); } catch (e) {
  console.error('данные не являются валидным JSON:', e.message);
  process.exit(1);
}
const stats = {
  dict: Object.keys(parsed.dict || {}).length,
  blocklist: Object.keys(parsed.blocklist || {}).length,
  localeRestore: Object.keys(parsed.localeRestore || {}).length,
  localeShared: Object.keys(parsed.localeShared || {}).length,
};
console.log('данные:', JSON.stringify(stats));

// Заменяем блок загрузки данных на встроенный литерал.
const OLD_BLOCK = `let DATA;
try {
  DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
} catch {
  DATA = null;
}`;

if (!tpl.includes(OLD_BLOCK)) {
  console.error('не найден блок загрузки данных в шаблоне');
  process.exit(1);
}

// Экранируем JSON для встраивания в JS-строку: используем обратные кавычки
// с экранированием только опасных последовательностей.
const embedded = 'let DATA = JSON.parse(' + JSON.stringify(data) + ');';

tpl = tpl.replace(OLD_BLOCK, embedded);

// Меняем сообщение об отсутствии данных.
tpl = tpl.replace(
  `  if (!DATA) {
    err('Не найден файл данных data.json рядом со скриптом.');
    dim('Он содержит переводы и должен лежать в той же папке.');
    return 1;
  }`,
  `  if (!DATA) {
    err('Встроенные данные повреждены. Скачайте файл заново.');
    return 1;
  }`
);

// Обновляем заголовок: теперь это один файл.
tpl = tpl.replace(
  ` * Один файл, двойной клик. Ничего не требует, кроме Node.js и установленной
 * LM Studio. Делает резервную копию, применяет переводы, проверяет результат
 * и откатывается при любой ошибке.`,
  ` * ОДИН ФАЙЛ. Двойной клик — и готово.
 * Данные переводов встроены внутрь, рядом ничего не нужно.
 * Требуется только Node.js и установленная LM Studio.
 * Делает резервную копию, применяет переводы, проверяет результат
 * и откатывается при любой ошибке.`
);

tpl = tpl.replace(
  ` * Данные переводов встроены в этот файл (секция DATA ниже).
 *
`,
  ''
);

fs.writeFileSync(outFile, tpl);
console.log(`\nсобран один файл: ${outFile}`);
console.log(`размер: ${(tpl.length / 1024 / 1024).toFixed(2)} МБ`);
