#!/usr/bin/env node
'use strict';
/**
 * Русификатор LM Studio — автономный установщик.
 *
 * Один файл, двойной клик. Ничего не требует, кроме Node.js и установленной
 * LM Studio. Делает резервную копию, применяет переводы, проверяет результат
 * и откатывается при любой ошибке.
 *
 * Что делает:
 *   1. Находит установку LM Studio.
 *   2. Закрывает приложение, если оно запущено.
 *   3. Копирует оригинальные бандлы в резервную папку (один раз).
 *   4. Переводит строки интерфейса в renderer и main.
 *   5. Восстанавливает отсутствующие ключи русского ресурса i18next.
 *   6. Проверяет синтаксис и целостность структуры.
 *   7. При ошибке возвращает всё как было.
 *
 * Данные переводов встроены в этот файл (секция DATA ниже).
 *
 * Использование:
 *   node rusi-lmstudio.js            — установить
 *   node rusi-lmstudio.js --check    — только проверить состояние
 *   node rusi-lmstudio.js --restore  — вернуть оригинал
 *   node rusi-lmstudio.js --help     — справка
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execSync } = require('child_process');

// ============================================================================
// ВСТРОЕННЫЕ ДАННЫЕ ПЕРЕВОДОВ
// ============================================================================
let DATA;
try {
  DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'data.json'), 'utf8'));
} catch {
  DATA = null;
}

// Цвета включаем только в настоящем терминале: cmd.exe с перенаправлением
// показывает ANSI-коды как мусор вида «[1m».
const USE_COLOR = process.stdout.isTTY === true;
const c = (code, text) => (USE_COLOR ? `\x1b[${code}m${text}\x1b[0m` : text);

const C = {
  bold: (s) => c('1', s),
  dim: (s) => c('2', s),
  red: (s) => c('31', s),
  green: (s) => c('32', s),
  yellow: (s) => c('33', s),
  blue: (s) => c('36', s),
};
const say = (m) => console.log(m);
const ok = (m) => console.log(`${C.green('  ✓')} ${m}`);
const warn = (m) => console.log(`${C.yellow('  !')} ${m}`);
const err = (m) => console.log(`${C.red('  ✗')} ${m}`);
const step = (m) => console.log(`\n${C.bold(m)}`);
const dim = (m) => console.log(`${C.dim('    ' + m)}`);

// ============================================================================
// ПОИСК УСТАНОВКИ LM STUDIO
// ============================================================================
function findLMStudio() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'LM Studio'),
    path.join(process.env.PROGRAMFILES || '', 'LM Studio'),
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'LM Studio'),
    path.join(os.homedir(), 'Applications', 'LM Studio.app', 'Contents', 'Resources', 'app'),
    '/Applications/LM Studio.app/Contents/Resources/app',
    path.join(os.homedir(), '.local', 'share', 'lm-studio'),
  ];
  for (const dir of candidates) {
    if (!dir) continue;
    const wp = path.join(dir, 'resources', 'app', '.webpack');
    if (fs.existsSync(path.join(wp, 'renderer', 'main_window.js'))) {
      return { root: dir, webpack: wp };
    }
    // macOS/Linux: сам каталог может быть resources/app
    const wp2 = path.join(dir, '.webpack');
    if (fs.existsSync(path.join(wp2, 'renderer', 'main_window.js'))) {
      return { root: dir, webpack: wp2 };
    }
  }
  return null;
}

// ============================================================================
// РАЗБОР БАНДЛА
// ============================================================================
const MODULE_HEADER = /(?:^|[,{])(\d{1,7}):(?:function\s*)?(?:\([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*\)|[A-Za-z_$][\w$]*)(?:\s*=>)?\s*\{/g;

function moduleHeaders(src) {
  const out = [];
  MODULE_HEADER.lastIndex = 0;
  let m;
  while ((m = MODULE_HEADER.exec(src)) !== null) {
    out.push({ id: Number(m[1]), headerStart: m.index, bodyStart: m.index + m[0].length - 1 });
  }
  return out;
}

function isRegexStart(src, i) {
  let j = i - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  if (j < 0) return true;
  const c = src[j];
  if (')]}'.includes(c)) return false;
  if (/[A-Za-z0-9_$]/.test(c)) {
    let k = j;
    while (k >= 0 && /[A-Za-z0-9_$]/.test(src[k])) k--;
    const word = src.slice(k + 1, j + 1);
    return ['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'case', 'do', 'else', 'yield', 'await'].includes(word);
  }
  return true;
}

function skipRegex(src, i) {
  let j = i + 1;
  let inClass = false;
  while (j < src.length) {
    const c = src[j];
    if (c === '\\') { j += 2; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) { j++; break; }
    else if (c === '\n') return -1;
    j++;
  }
  while (j < src.length && /[a-z]/.test(src[j])) j++;
  return j;
}

function findBodyEnd(src, braceStart) {
  let i = braceStart, depth = 0, state = null;
  while (i < src.length) {
    const c = src[i];
    if (state === null) {
      if (c === '"' || c === "'" || c === '`') { state = c; i++; continue; }
      if (c === '/' && src[i + 1] === '/') { state = '//'; i += 2; continue; }
      if (c === '/' && src[i + 1] === '*') { state = '/*'; i += 2; continue; }
      if (c === '/') {
        if (isRegexStart(src, i)) { const nx = skipRegex(src, i); if (nx > 0) { i = nx; continue; } }
        i++; continue;
      }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return i; }
      i++; continue;
    }
    if (state === '//') { if (c === '\n') state = null; i++; continue; }
    if (state === '/*') { if (c === '*' && src[i + 1] === '/') { state = null; i += 2; continue; } i++; continue; }
    if (c === '\\') { i += 2; continue; }
    if (c === state) { state = null; i++; continue; }
    i++;
  }
  return -1;
}

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
function decodeEscape(src, i) {
  const c = src[i];
  if (c === undefined) return ['', i];
  if (c === 'x') {
    const h = src.slice(i + 1, i + 3);
    if (/^[0-9a-fA-F]{2}$/.test(h)) return [String.fromCharCode(parseInt(h, 16)), i + 3];
    return ['x', i + 1];
  }
  if (c === 'u') {
    if (src[i + 1] === '{') {
      const close = src.indexOf('}', i + 2);
      if (close !== -1) {
        const h = src.slice(i + 2, close);
        if (/^[0-9a-fA-F]+$/.test(h)) return [String.fromCodePoint(parseInt(h, 16)), close + 1];
      }
      return ['u', i + 1];
    }
    const h = src.slice(i + 1, i + 5);
    if (/^[0-9a-fA-F]{4}$/.test(h)) return [String.fromCharCode(parseInt(h, 16)), i + 5];
    return ['u', i + 1];
  }
  if (Object.prototype.hasOwnProperty.call(ESCAPES, c)) return [ESCAPES[c], i + 1];
  if (c === '\n') return ['', i + 1];
  return [c, i + 1];
}

function collectLiterals(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '/') {
      if (isRegexStart(src, i)) { const nx = skipRegex(src, i); if (nx > 0) { i = nx; continue; } }
      i++; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      const start = i;
      i++;
      let value = '';
      let closed = false;
      let hasExpr = false;
      while (i < n) {
        const ch = src[i];
        if (ch === '\\') { const [t, nx] = decodeEscape(src, i + 1); value += t; i = nx; continue; }
        if (ch === quote) { closed = true; i++; break; }
        if (quote === '`' && ch === '$' && src[i + 1] === '{') {
          let depth = 1;
          i += 2;
          while (i < n && depth > 0) {
            const d = src[i];
            if (d === '\\') { i += 2; continue; }
            if (d === '{') depth++;
            else if (d === '}') depth--;
            i++;
          }
          value += '\u0000';
          hasExpr = true;
          continue;
        }
        value += ch;
        i++;
      }
      if (closed) out.push({ start, end: i, quote, value, hasExpr, prefix: src.slice(Math.max(0, start - 80), start) });
      continue;
    }
    i++;
  }
  return out;
}

function escapeText(text, quote) {
  let out = '';
  for (const ch of text) {
    if (ch === '\\') { out += '\\\\'; continue; }
    if (ch === quote) { out += '\\' + quote; continue; }
    if (ch === '\n') { out += '\\n'; continue; }
    if (ch === '\r') { out += '\\r'; continue; }
    if (ch === '\t') { out += '\\t'; continue; }
    if (ch === '$') { out += '\\$'; continue; }
    out += ch;
  }
  return out;
}

function encodeLiteral(text, quote) {
  return quote + escapeText(text, quote) + quote;
}

// ============================================================================
// ОПРЕДЕЛЕНИЕ МОДУЛЕЙ
// ============================================================================
function moduleBounds(src) {
  const out = [];
  for (const h of moduleHeaders(src)) {
    const end = findBodyEnd(src, h.bodyStart);
    if (end === -1) continue;
    out.push({ id: h.id, start: h.headerStart, end, body: src.slice(h.bodyStart + 1, end) });
  }
  return out;
}

function localeModuleIds(src) {
  const ids = new Set();
  for (const h of moduleHeaders(src)) {
    const end = findBodyEnd(src, h.bodyStart);
    if (end === -1) continue;
    const body = src.slice(h.bodyStart + 1, end);
    const callAt = body.indexOf('.exports=JSON.parse(');
    if (callAt === -1) continue;
    const argStart = callAt + '.exports=JSON.parse('.length;
    const lits = collectLiterals(body.slice(argStart)).filter((l) => l.start === 0);
    if (lits.length !== 1) continue;
    let obj;
    try { obj = JSON.parse(lits[0].value); } catch { continue; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    ids.add(h.id);
  }
  return ids;
}

const LIB_MARKERS = [
  /monaco/i, /ts\.createSourceFile/, /ScriptTarget/, /KaTeX/, /chevrotain/,
  /MultiMode Lexer/, /editor\.contrib/, /vs\/editor/, /standaloneEditor/,
  /InlineCompletions/, /In-Editor Find Widget/,
];
function vendorModuleIds(bounds) {
  const ids = new Set();
  const VENDOR = [
    'editor.action.', 'inlineEdit', '_getViewModel', 'registerEditorCommand',
    'registerEditorAction', 'IStandaloneCodeEditor', 'TokenizationRegistry',
    'TextModel', 'EditorOption', 'registerLanguage', 'languageConfiguration',
    'codeEditorService', 'CommandRegistry', 'KeybindingRegistry', 'quickInput',
    'SuggestController', 'ContextKeyExpr', 'IEditorOptions',
  ];
  for (const b of bounds) {
    if (!b.body) continue;
    const head = b.body.slice(0, 3000);
    if (LIB_MARKERS.some((re) => re.test(head))) { ids.add(b.id); continue; }
    const descr = (b.body.match(/description['"]?\s*:\s*['"]/g) || []).length;
    const hasReact = /react\.element|jsx\)/.test(b.body);
    if (descr > 30 && !hasReact) { ids.add(b.id); continue; }
    let hits = 0;
    for (const m of VENDOR) if (b.body.includes(m)) hits++;
    if (hits >= 3) ids.add(b.id);
  }
  return ids;
}

const DOC_MARKER = /route:"[^"]+",metadata:\{title:/;

// ============================================================================
// ПРИМЕНЕНИЕ ПЕРЕВОДОВ
// ============================================================================
const TEXT_PROPS = /^(?:children|label|title|placeholder|tooltip|text|description|message|header|subtitle|buttonLabel|confirmText|cancelText|hint|content|caption|heading|labelText|helperText|emptyText|errorText|successText|confirmOverwriteTitle|confirmOverwriteMessage|tooltipText|subtitleText|titleText|placeholderText|confirmLabel|cancelLabel|dismissLabel|submitLabel|notice|warning|reason|detail|details|summary|note|bodyContent|buttonText|loadingText|displayName|sectionTitle|sectionNameTranslationKeyOrTitle|navLabel|emptyStateText|statusText|dialogTitle|modalTitle|actionLabel|emptyMessage|errorMessage|loadingMessage|successMessage|badge|chipLabel|altText|ariaLabel)$/;

function localizeRenderer(src, dict, blocklist) {
  const bounds = moduleBounds(src);
  const localeIds = localeModuleIds(src);
  const vendorIds = vendorModuleIds(bounds);

  // Модуль документации: находим по маркеру статей.
  let docId = -1;
  for (const b of bounds) {
    if (DOC_MARKER.test(b.body.slice(0, 4000))) { docId = b.id; break; }
  }

  const moduleOf = (pos) => {
    let best = null;
    for (const b of bounds) if (b.start <= pos) best = b; else break;
    return best;
  };

  const edits = [];
  for (const l of collectLiterals(src)) {
    const ru = dict[l.value];
    if (ru === undefined || ru === l.value) continue;
    if (blocklist[l.value] !== undefined) continue;
    const mod = moduleOf(l.start);
    if (!mod) continue;
    if (mod.id === docId || localeIds.has(mod.id) || vendorIds.has(mod.id)) continue;
    const pm = l.prefix.match(/([A-Za-z_$][\w$-]*)\s*:\s*$/);
    if (!pm || !TEXT_PROPS.test(pm[1])) continue;
    if (l.hasExpr) continue; // шаблоны отдельно
    edits.push({ start: l.start, end: l.end, quote: l.quote, from: l.value, to: ru });
  }

  // Дедупликация и снятие перекрытий.
  const byRange = new Map();
  for (const e of edits) { const k = `${e.start}:${e.end}`; if (!byRange.has(k)) byRange.set(k, e); }
  const sorted = [...byRange.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const e of sorted) {
    const last = kept[kept.length - 1];
    if (last && e.start < last.end) continue;
    kept.push(e);
  }

  kept.sort((a, b) => b.start - a.start);
  let out = src;
  let applied = 0;
  for (const e of kept) {
    out = out.slice(0, e.start) + encodeLiteral(e.to, e.quote) + out.slice(e.end);
    applied++;
  }
  return { out, applied };
}

function localizeMain(src, dict, blocklist) {
  // Определяем обфускацию.
  const arrFnMatch = src.match(/function ([A-Za-z_$][\w$]*)\(\)\{const ([A-Za-z_$][\w$]*)=\['/);
  if (!arrFnMatch) return { out: src, applied: 0, note: 'обфускация не распознана' };
  const arrFnName = arrFnMatch[1];
  const decMatch = new RegExp(`function ([A-Za-z_$][\\w$]*)\\([A-Za-z_$][\\w$]*,[A-Za-z_$][\\w$]*\\)\\{const [A-Za-z_$][\\w$]*=${arrFnName}\\(\\);`).exec(src);
  if (!decMatch) return { out: src, applied: 0, note: 'декодер не найден' };
  const decBodyStart = src.indexOf('{', decMatch.index);
  const decBodyEnd = findBodyEnd(src, decBodyStart);
  const decBody = src.slice(decBodyStart, decBodyEnd);
  const offMatch = decBody.match(/-0x([0-9a-fA-F]+)/);
  if (!offMatch) return { out: src, applied: 0, note: 'смещение не найдено' };
  const offset = parseInt(offMatch[1], 16);

  // Границы массива строк.
  const declAt = src.indexOf(`${arrFnMatch[2]}=[`);
  const open = src.indexOf('[', declAt);
  let depth = 0, i = open, close = -1;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const q = c; i++;
      while (i < src.length) { if (src[i] === '\\') { i += 2; continue; } if (src[i] === q) { i++; break; } i++; }
      continue;
    }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { close = i; break; } }
    i++;
  }
  if (close === -1) return { out: src, applied: 0, note: 'конец массива не найден' };

  const arrLits = collectLiterals(src.slice(open + 1, close));
  const N = arrLits.length;

  // Число прокруток: считаем контрольную сумму.
  let rotations = 0;
  let runtime = null;
  try {
    const brace = src.indexOf('{', src.indexOf(`function ${arrFnName}(`));
    const end = findBodyEnd(src, brace);
    const fnText = src.slice(src.indexOf(`function ${arrFnName}(`), end + 1);
    // Используем новый Function вместо vm: без внешних зависимостей.
    const fn = new Function(`${fnText}; return ${arrFnName}();`);
    runtime = fn();
    const rotMatch = src.match(new RegExp(`\\(function\\([^)]*\\)\\{[\\s\\S]{0,2000}?\\}\\(${arrFnName},(0x[0-9a-fA-F]+)\\)`));
    if (rotMatch) {
      const target = parseInt(rotMatch[1], 16);
      const sumMatch = rotMatch[0].match(/const ([A-Za-z_$][\w$]*)=([^;]+);if\(\1===/);
      if (sumMatch) {
        let expr = sumMatch[2];
        for (const m of expr.matchAll(/([A-Za-z_$][\w$]*)\(0x[0-9a-fA-F]+\)/g)) {
          expr = expr.split(new RegExp(`${m[1].replace(/\$/g, '\\$')}\\(`, 'g')).join('dec(');
        }
        const check = new Function('dec', 'parseInt', `return (${expr});`);
        for (let r = 0; r < runtime.length; r++) {
          if (check((idx) => runtime[idx - offset], parseInt) === target) { rotations = r; break; }
          runtime.push(runtime.shift());
        }
      }
    }
  } catch (e) {
    return { out: src, applied: 0, note: `прокрутка не вычислена: ${e.message}` };
  }

  const filePosOf = (ri) => (((ri + rotations) % N) + N) % N;
  const edits = [];
  for (let ri = 0; ri < runtime.length; ri++) {
    const v = runtime[ri];
    if (typeof v !== 'string') continue;
    const ru = dict[v];
    if (ru === undefined || ru === v) continue;
    if (blocklist[v] !== undefined) continue;
    const fp = filePosOf(ri);
    const lit = arrLits[fp];
    if (!lit || lit.value !== v) continue;
    edits.push({ start: open + 1 + lit.start, end: open + 1 + lit.end, quote: lit.quote, from: v, to: ru });
  }
  // Литералы вне массива.
  const outside = collectLiterals(src).filter((l) => l.start < open || l.start > close);
  for (const l of outside) {
    const ru = dict[l.value];
    if (ru === undefined || ru === l.value) continue;
    if (blocklist[l.value] !== undefined) continue;
    edits.push({ start: l.start, end: l.end, quote: l.quote, from: l.value, to: ru });
  }

  const byRange = new Map();
  for (const e of edits) { const k = `${e.start}:${e.end}`; if (!byRange.has(k)) byRange.set(k, e); }
  const sorted = [...byRange.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const e of sorted) {
    const last = kept[kept.length - 1];
    if (last && e.start < last.end) continue;
    kept.push(e);
  }

  kept.sort((a, b) => b.start - a.start);
  let out = src;
  let applied = 0;
  for (const e of kept) {
    out = out.slice(0, e.start) + encodeLiteral(e.to, e.quote) + out.slice(e.end);
    applied++;
  }
  return { out, applied, rotations, offset };
}

// Свойства, значение которых служит идентификатором, а не текстом.
// Второй проход их не трогает: перевод такого значения ломает поведение.
const ID_PROPS = /^(?:id|key|value|type|kind|status|mode|variant|action|command|event|role|slug|route|path|channel|locale|lang|language|theme|engine|backend|platform|arch|direction|orientation|position|scope|target|format|tabId|thisTab|selectedTab|activeTab|pageId|navKey|optionKey|tab|as|component|tag)$/;

// `name` особая: в компонентах-кнопках это подпись (можно переводить),
// а в фильтрах файлов, расширениях и подобном — идентификатор (нельзя).
const NAME_IS_LABEL = /(?:AppHeaderButton|Button|SettingsNav|MenuItem|NavButton|IconButton|Tooltip|Badge|Tab)\s*,\s*\{[^}]*$/;

// Второй проход: строки в позициях, которые не покрывает строгий фильтр,
// но которые видит пользователь:
//   - элементы JSX-массивов:  ,"New Folder"]
//   - ветви тернарных операторов:  ?"":"Текст"
//   - константы вида  NAMED_CONST="Текст"
//   - заголовки ошибок/подсказок.
//
// Эти позиции безопасны, потому что блок-лист уже отсёк всё, что служит
// идентификатором состояния, а вендорные модули и документация исключены.
function localizeRendererExtra(src, dict, blocklist) {
  const bounds = moduleBounds(src);
  const localeIds = localeModuleIds(src);
  const vendorIds = vendorModuleIds(bounds);

  let docId = -1;
  for (const b of bounds) {
    if (DOC_MARKER.test(b.body.slice(0, 4000))) { docId = b.id; break; }
  }

  const moduleOf = (pos) => {
    let best = null;
    for (const b of bounds) if (b.start <= pos) best = b; else break;
    return best;
  };

  const edits = [];
  for (const l of collectLiterals(src)) {
    const ru = dict[l.value];
    if (ru === undefined || ru === l.value) continue;
    if (blocklist[l.value] !== undefined) continue;
    if (l.hasExpr) continue;
    const mod = moduleOf(l.start);
    if (!mod) continue;
    if (mod.id === docId || localeIds.has(mod.id) || vendorIds.has(mod.id)) continue;

    // Уже переведённые строки пропускаем.
    if (/[А-Яа-яЁё]/.test(l.value)) continue;

    const before = l.prefix;
    const after = src.slice(l.end, l.end + 30);

    // Свойства-идентификаторы не трогаем ни в каком проходе.
    const propMatch = before.match(/([A-Za-z_$][\w$-]*)\s*:\s*$/);
    if (propMatch && ID_PROPS.test(propMatch[1])) continue;

    // `name` переводим только там, где это подпись компонента-кнопки:
    // перед литералом стоит имя компонента и открывающая фигурная скобка.
    if (propMatch && propMatch[1] === 'name' && !NAME_IS_LABEL.test(before)) continue;

    // Условия второго прохода.
    const jsxArray = /,\s*$/.test(before) && /^\s*[\],)]/.test(after);
    const ternary = /\?\s*$/.test(before) || /:\s*$/.test(before) || /\?\?\s*$/.test(before) || /\|\|\s*$/.test(before);
    const constant = /[A-Z][A-Z0-9_]{2,}\s*=\s*$/.test(before);
    const callArg = /\(\s*$/.test(before) && /^\s*[,)]/.test(after);

    if (!jsxArray && !ternary && !constant && !callArg) continue;

    // Отсекаем явно технические значения.
    if (/^(?:[a-z][\w-]*|[A-Z_]+|[#.][\w-]+|\d.*)$/.test(l.value)) continue;
    if (!/\s/.test(l.value) && l.value.length < 12) continue;

    edits.push({ start: l.start, end: l.end, quote: l.quote, to: ru });
  }

  const byRange = new Map();
  for (const e of edits) { const k = `${e.start}:${e.end}`; if (!byRange.has(k)) byRange.set(k, e); }
  const sorted = [...byRange.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const e of sorted) {
    const last = kept[kept.length - 1];
    if (last && e.start < last.end) continue;
    kept.push(e);
  }

  kept.sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of kept) {
    out = out.slice(0, e.start) + encodeLiteral(e.to, e.quote) + out.slice(e.end);
  }
  return { out, applied: kept.length };
}

// Финальная защита: откат переводов, попавших в опасные позиции.
//
// После всех проходов проверяем, не оказался ли перевод в месте, где строка
// служит идентификатором: фильтры файлов, структуры с type/name, сравнения,
// switch/case, горячие клавиши. Такие переводы возвращаем на английский.
function revertDangerous(src, masterDict) {
  // Обратное соответствие ru -> en.
  const ruToEn = {};
  for (const [en, ru] of Object.entries(masterDict)) {
    if (typeof ru !== 'string' || !ru || ru === en) continue;
    if (ruToEn[ru] === undefined) ruToEn[ru] = en;
  }

  const edits = [];
  for (const l of collectLiterals(src)) {
    const v = l.value;
    if (typeof v !== 'string' || !v) continue;
    if (!/[А-Яа-яЁё]/.test(v)) continue;

    const before = l.prefix;
    const after = src.slice(l.end, l.end + 60);

    // Безопасно: defaultValue в вызове перевода.
    if (/defaultValue\s*:\s*$/.test(before)) continue;
    // Безопасно: подпись компонента-кнопки.
    if (/(?:AppHeaderButton|Button|SettingsNav\w*|MenuItem|NavButton|IconButton|Tab|Badge)\s*,\s*\{[^}]*name:\s*$/.test(before)) continue;

    let danger = false;
    // Фильтры файловых диалогов.
    if (/filters\s*:\s*\[[^\]]*$/.test(before) || /extensions\s*:\s*\[/.test(after)) danger = true;
    // Сравнения и case.
    else if (/(?:===|!==|==|!=)\s*$/.test(before) || /\bcase\s*$/.test(before)) danger = true;
    // Горячие клавиши.
    else if (/\b(?:Mod|Shift|Cmd|Ctrl|Alt)-/.test(v)) danger = true;
    // name в структурах-описаниях (type:"...", name:"...").
    else if (/(?:^|[,{])\s*type\s*:\s*"[^"]*"\s*,\s*name\s*:\s*$/.test(before)) danger = true;

    if (!danger) continue;
    const en = ruToEn[v];
    if (en === undefined) continue;
    edits.push({ start: l.start, end: l.end, quote: l.quote, from: v, to: en });
  }

  if (!edits.length) return { out: src, applied: 0 };

  const byRange = new Map();
  for (const e of edits) { const k = `${e.start}:${e.end}`; if (!byRange.has(k)) byRange.set(k, e); }
  const kept = [...byRange.values()].sort((a, b) => b.start - a.start);

  let out = src;
  let applied = 0;
  for (const e of kept) {
    const parsed = collectLiterals('x=' + out.slice(e.start, e.end))[0];
    if (!parsed || parsed.value !== e.from) continue;
    out = out.slice(0, e.start) + encodeLiteral(e.to, e.quote) + out.slice(e.end);
    applied++;
  }
  return { out, applied };
}

// ============================================================================
// ВОССТАНОВЛЕНИЕ КЛЮЧЕЙ ЛОКАЛИЗАЦИИ
// ============================================================================
function restoreLocale(src, localeRestore, localeShared) {
  // Находим присваивание и определение русского набора.
  let assignAt = -1, varName = null;
  {
    const re = /e\.RussianStrings=([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(src)) !== null) { assignAt = m.index; varName = m[1]; }
  }
  if (assignAt === -1) return { out: src, applied: 0, note: 'RussianStrings не найдено' };

  // Определение рядом с присваиванием.
  const searchFrom = Math.max(0, assignAt - 20000);
  const seg = src.slice(searchFrom, assignAt);
  let defMatch = null;
  {
    const re = new RegExp(`const ${varName}=\\{`, 'g');
    let m;
    while ((m = re.exec(seg)) !== null) defMatch = m;
  }
  if (!defMatch) return { out: src, applied: 0, note: 'определение набора не найдено' };
  const defStart = searchFrom + defMatch.index;

  let depth = 0, i = src.indexOf('{', defStart), end = -1;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < src.length) { if (src[i] === '\\') { i += 2; continue; } if (src[i] === q) { i++; break; } i++; }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { end = i; break; } }
    i++;
  }
  if (end === -1) return { out: src, applied: 0, note: 'конец определения не найден' };
  const def = src.slice(defStart, end + 1);

  // namespace -> переменная.
  const nsToVar = {};
  for (const p of def.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)/g)) nsToVar[p[1]] = p[2];

  // Имя require и обёртки __importDefault в модуле ресурсов.
  const resBodyAt = src.lastIndexOf(':(', defStart);
  const header = src.slice(resBodyAt, resBodyAt + 80);
  const rm = header.match(/\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)/);
  const reqName = rm ? rm[3] : 'a';
  const impMatch = src.slice(resBodyAt, resBodyAt + 5000).match(/var ([A-Za-z_$][\w$]*)=this&&this\.__importDefault/);
  const impName = impMatch ? impMatch[1] : null;

  // Группируем ключи по namespace.
  const byNs = {};
  for (const [key, ru] of Object.entries(localeRestore)) {
    if (typeof ru !== 'string' || !ru.trim()) continue;
    const [ns, ...rest] = key.split('.');
    (byNs[ns] ||= {})[rest.join('.')] = ru;
  }

  let out = src;
  let totalAdded = 0;
  const handledNs = new Set();

  for (const [ns, keys] of Object.entries(byNs)) {
    const v = nsToVar[ns];
    if (!v) continue;
    // Ищем модуль этого namespace.
    let modId = null;
    for (const re of [
      new RegExp(`\\b${v}=${impName ? impName.replace(/\$/g, '\\$') + '\\(' : ''}${reqName}\\((\\d{1,7})\\)\\)`),
      new RegExp(`\\b${v}=${reqName}\\((\\d{1,7})\\)`),
    ]) {
      const m = re.exec(src.slice(resBodyAt, resBodyAt + 20000));
      if (m) { modId = Number(m[1]); break; }
    }
    if (modId === null) continue;

    // Читаем модуль.
    let target = null;
    for (const h of moduleHeaders(out)) {
      if (h.id !== modId) continue;
      const e2 = findBodyEnd(out, h.bodyStart);
      if (e2 === -1) break;
      const body = out.slice(h.bodyStart + 1, e2);
      const callAt = body.indexOf('.exports=JSON.parse(');
      if (callAt === -1) break;
      const argStart = callAt + '.exports=JSON.parse('.length;
      const lits = collectLiterals(body.slice(argStart)).filter((l) => l.start === 0);
      if (lits.length !== 1) break;
      let obj;
      try { obj = JSON.parse(lits[0].value); } catch { break; }
      target = { obj, litStart: h.bodyStart + 1 + argStart, litEnd: h.bodyStart + 1 + argStart + lits[0].end, quote: lits[0].quote };
      break;
    }
    if (!target) continue;

    let added = 0;
    for (const [k, ru] of Object.entries(keys)) {
      if (target.obj[k] === undefined) { target.obj[k] = ru; added++; }
    }
    if (added > 0) {
      const newLit = encodeLiteral(JSON.stringify(target.obj), target.quote);
      out = out.slice(0, target.litStart) + newLit + out.slice(target.litEnd);
      totalAdded += added;
    }
    handledNs.add(ns);
  }

  // namespace shared: если в русском наборе void 0 — подключаем существующий модуль.
  if (!handledNs.has('shared') && /shared\s*:\s*(?:void 0x0|void 0|undefined)/.test(out)) {
    // Ищем русский модуль с ключом copyLmStudioLinkButton/toolTip.
    let sharedId = null;
    for (const h of moduleHeaders(out)) {
      const e2 = findBodyEnd(out, h.bodyStart);
      if (e2 === -1) continue;
      const body = out.slice(h.bodyStart + 1, e2);
      const callAt = body.indexOf('.exports=JSON.parse(');
      if (callAt === -1) continue;
      const argStart = callAt + '.exports=JSON.parse('.length;
      const lits = collectLiterals(body.slice(argStart)).filter((l) => l.start === 0);
      if (lits.length !== 1) continue;
      let obj;
      try { obj = JSON.parse(lits[0].value); } catch { continue; }
      if (!obj || typeof obj !== 'object') continue;
      if (obj['copyLmStudioLinkButton/toolTip'] === undefined) continue;
      const cyr = (lits[0].value.match(/[А-Яа-яЁё]/g) || []).length;
      if (cyr < 100) continue;
      // Проверяем, что все нужные ключи на месте.
      const need = Object.keys(localeShared);
      const has = need.filter((k) => obj[k] !== undefined).length;
      if (has < need.length * 0.5) continue;
      sharedId = h.id;
      // Дописываем недостающие ключи.
      let added = 0;
      for (const [k, ru] of Object.entries(localeShared)) {
        if (obj[k] === undefined) { obj[k] = ru; added++; }
      }
      if (added > 0) {
        const newLit = encodeLiteral(JSON.stringify(obj), lits[0].quote);
        const litStart = h.bodyStart + 1 + argStart;
        out = out.slice(0, litStart) + newLit + out.slice(litStart + lits[0].end);
        totalAdded += added;
      }
      break;
    }
    if (sharedId !== null) {
      // Подключаем в определении.
      const repl = impName
        ? `shared:${impName}(${reqName}(${sharedId})).default`
        : `shared:${reqName}(${sharedId}).default`;
      const newDef = def.replace(/shared\s*:\s*(?:void 0x0|void 0|undefined)/, repl);
      // Пересчитываем позицию определения: out изменился, ищем заново.
      const assignAt2 = out.indexOf(`e.RussianStrings=${varName}`);
      const from2 = Math.max(0, assignAt2 - 20000);
      const seg2 = out.slice(from2, assignAt2);
      let dm2 = null;
      {
        const re = new RegExp(`const ${varName}=\\{`, 'g');
        let m;
        while ((m = re.exec(seg2)) !== null) dm2 = m;
      }
      if (dm2) {
        const ds2 = from2 + dm2.index;
        let d2 = 0, i2 = out.indexOf('{', ds2), e2b = -1;
        while (i2 < out.length) {
          const c = out[i2];
          if (c === '"' || c === "'" || c === '`') {
            const q = c; i2++;
            while (i2 < out.length) { if (out[i2] === '\\') { i2 += 2; continue; } if (out[i2] === q) { i2++; break; } i2++; }
            continue;
          }
          if (c === '{') d2++;
          else if (c === '}') { d2--; if (d2 === 0) { e2b = i2; break; } }
          i2++;
        }
        if (e2b !== -1) {
          const cur = out.slice(ds2, e2b + 1);
          const fixed = cur.replace(/shared\s*:\s*(?:void 0x0|void 0|undefined)/, repl);
          out = out.slice(0, ds2) + fixed + out.slice(e2b + 1);
        }
      }
    }
  }

  return { out, applied: totalAdded, note: `${handledNs.size} namespace` };
}

// ============================================================================
// ПРОВЕРКИ
// ============================================================================
function syntaxOk(file) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// Проверка синтаксиса для временного файла.
//
// ВАЖНО: `node --check` отказывается разбирать файлы с расширением, отличным
// от .js/.mjs/.cjs — например .tmp даёт ERR_UNKNOWN_FILE_EXTENSION. Поэтому
// проверяем содержимое через временную копию с расширением .js рядом.
function syntaxOkText(text, dir) {
  const probe = path.join(dir, `.rusi-probe-${process.pid}.js`);
  try {
    fs.writeFileSync(probe, text);
    execFileSync(process.execPath, ['--check', probe], { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  } finally {
    try { fs.unlinkSync(probe); } catch { /* уже удалён */ }
  }
}

function literalCount(src) { return collectLiterals(src).length; }

function isAppRunning() {
  try {
    if (process.platform === 'win32') {
      const out = execSync('tasklist /FI "IMAGENAME eq LM Studio.exe" /NH', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
      return /LM Studio\.exe/i.test(out);
    }
    const out = execSync('pgrep -f "LM Studio" || true', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    return out.trim().length > 0;
  } catch { return false; }
}

function stopApp() {
  try {
    if (process.platform === 'win32') {
      execSync('taskkill /IM "LM Studio.exe" /F', { stdio: 'ignore' });
    } else {
      execSync('pkill -f "LM Studio" || true', { stdio: 'ignore' });
    }
    return true;
  } catch { return false; }
}

// ============================================================================
// ОСНОВНОЙ ПРОЦЕСС
// ============================================================================
function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--restore') ? 'restore'
    : args.includes('--check') ? 'check'
    : args.includes('--help') || args.includes('-h') ? 'help'
    : 'install';

  say(`${C.bold(C.blue('Русификатор LM Studio'))}`);
  say(`${C.dim('автономный установщик, версия данных 0.4.29+2')}`);

  if (mode === 'help') {
    say(`
${C.bold('Использование')}
  node rusi-lmstudio.js             установить русификацию
  node rusi-lmstudio.js --check     проверить состояние
  node rusi-lmstudio.js --restore   вернуть оригинал
  node rusi-lmstudio.js --help      эта справка

${C.bold('Что делает установка')}
  • находит LM Studio и закрывает её, если запущена
  • сохраняет оригиналы в папку backup рядом с приложением
  • переводит строки интерфейса и восстанавливает ключи локализации
  • проверяет синтаксис и структуру, при ошибке откатывается
`);
    return 0;
  }

  // --- Данные ---
  if (!DATA) {
    err('Не найден файл данных data.json рядом со скриптом.');
    dim('Он содержит переводы и должен лежать в той же папке.');
    return 1;
  }

  // --- Поиск LM Studio ---
  step('1. Поиск LM Studio');
  const found = findLMStudio();
  if (!found) {
    err('LM Studio не найдена.');
    dim('Проверьте, что приложение установлено обычным способом.');
    return 1;
  }
  const renderer = path.join(found.webpack, 'renderer', 'main_window.js');
  const mainFile = path.join(found.webpack, 'main', 'index.js');
  ok(`найдена: ${found.root}`);
  dim(`renderer: ${(fs.statSync(renderer).size / 1048576).toFixed(1)} МБ`);

  // --- Резервная копия ---
  const backupDir = path.join(path.dirname(found.root), 'lmstudio-ru-backup');
  const backupRenderer = path.join(backupDir, 'main_window.js');
  const backupMain = path.join(backupDir, 'index.js');
  const hasBackup = fs.existsSync(backupRenderer) && fs.existsSync(backupMain);

  if (mode === 'restore') {
    step('Возврат оригинала');
    if (!hasBackup) {
      err(`Резервная копия не найдена: ${backupDir}`);
      return 1;
    }
    if (isAppRunning()) {
      warn('LM Studio запущена — закрываю');
      stopApp();
      // Ждём освобождения файлов.
      for (let i = 0; i < 20 && isAppRunning(); i++) {
        try { execSync(process.platform === 'win32' ? 'ping -n 2 127.0.0.1 >nul' : 'sleep 0.5', { stdio: 'ignore' }); } catch {}
      }
    }
    fs.copyFileSync(backupRenderer, renderer);
    fs.copyFileSync(backupMain, mainFile);
    ok('оригинальные файлы возвращены');
    say(`\n${C.green(C.bold('Готово.'))} Запустите LM Studio заново.`);
    return 0;
  }

  // --- Проверка состояния ---
  if (mode === 'check') {
    step('Состояние');
    const rSrc = fs.readFileSync(renderer, 'utf8');
    const cyr = (rSrc.match(/[А-Яа-яЁё]/g) || []).length;
    const localized = cyr > 50000;
    say(`  кириллицы в renderer: ${cyr.toLocaleString('ru')}`);
    say(`  русификация: ${localized ? C.green('применена') : C.yellow('не применена')}`);
    say(`  резервная копия: ${hasBackup ? C.green('есть') : C.yellow('нет')} (${backupDir})`);
    say(`  LM Studio запущена: ${isAppRunning() ? 'да' : 'нет'}`);
    return 0;
  }

  // --- Установка ---
  step('2. Подготовка');
  if (isAppRunning()) {
    warn('LM Studio запущена — закрываю');
    stopApp();
    let waited = 0;
    while (isAppRunning() && waited < 20) {
      try { execSync(process.platform === 'win32' ? 'ping -n 2 127.0.0.1 >nul' : 'sleep 0.5', { stdio: 'ignore' }); } catch {}
      waited++;
    }
    if (isAppRunning()) {
      err('Не удалось закрыть LM Studio. Закройте её вручную и повторите.');
      return 1;
    }
    ok('LM Studio закрыта');
  } else {
    ok('LM Studio не запущена');
  }

  if (!hasBackup) {
    fs.mkdirSync(backupDir, { recursive: true });
    fs.copyFileSync(renderer, backupRenderer);
    fs.copyFileSync(mainFile, backupMain);
    ok(`резервная копия создана: ${backupDir}`);
  } else {
    ok('резервная копия уже есть');
  }

  // --- Применение ---
  step('3. Перевод интерфейса');
  const origRenderer = fs.readFileSync(backupRenderer, 'utf8');
  const origMain = fs.readFileSync(backupMain, 'utf8');
  const origLitCount = literalCount(origRenderer);

  let rSrc = fs.readFileSync(renderer, 'utf8');
  // Если renderer уже русифицирован — начинаем с оригинала (идемпотентность).
  if (literalCount(rSrc) !== origLitCount || (rSrc.match(/[А-Яа-яЁё]/g) || []).length > 50000) {
    dim('файл уже обработан — начинаю с оригинала');
    rSrc = origRenderer;
  }

  const rRes = localizeRenderer(rSrc, DATA.dict, DATA.blocklist);
  ok(`renderer: переведено ${rRes.applied.toLocaleString('ru')} строк`);

  // Второй проход: JSX-массивы, тернарные ветви, константы, аргументы вызовов.
  const rRes2 = localizeRendererExtra(rRes.out, DATA.dict, DATA.blocklist);
  if (rRes2.applied > 0) ok(`renderer: дополнено ${rRes2.applied.toLocaleString('ru')} строк`);
  const rendererAfterExtra = rRes2.out;

  let mSrc = fs.readFileSync(mainFile, 'utf8');
  if ((mSrc.match(/[А-Яа-яЁё]/g) || []).length > 10000) {
    dim('main уже обработан — начинаю с оригинала');
    mSrc = origMain;
  }
  const mRes = localizeMain(mSrc, DATA.dict, DATA.blocklist);
  if (mRes.note) warn(`main: ${mRes.note}`);
  else ok(`main: переведено ${mRes.applied.toLocaleString('ru')} строк`);

  // --- Восстановление локализации ---
  step('4. Восстановление русского ресурса');
  const locRes = restoreLocale(rendererAfterExtra, DATA.localeRestore, DATA.localeShared);
  if (locRes.note) dim(locRes.note);
  ok(`добавлено ключей: ${locRes.applied.toLocaleString('ru')}`);
  let finalRenderer = locRes.out;

  // --- Укорочение подписей ---
  if (DATA.shorten && Object.keys(DATA.shorten).length) {
    const lits = collectLiterals(finalRenderer);
    const shortEdits = [];
    for (const l of lits) {
      const to = DATA.shorten[l.value];
      if (typeof to !== 'string' || to === l.value) continue;
      shortEdits.push({ start: l.start, end: l.end, quote: l.quote, to });
    }
    shortEdits.sort((a, b) => b.start - a.start);
    for (const e of shortEdits) {
      finalRenderer = finalRenderer.slice(0, e.start) + encodeLiteral(e.to, e.quote) + finalRenderer.slice(e.end);
    }
    if (shortEdits.length) ok(`укорочено подписей: ${shortEdits.length}`);
  }

  // --- Финальная защита: откат переводов в опасных позициях ---
  const guard = revertDangerous(finalRenderer, DATA.dict);
  if (guard.applied > 0) {
    finalRenderer = guard.out;
    ok(`защита: возвращено на английский ${guard.applied} строк в опасных позициях`);
  }

  // --- Запись ---
  step('5. Запись и проверка');
  const rendererDir = path.dirname(renderer);
  const mainDir = path.dirname(mainFile);

  // Проверка синтаксиса ДО замены (через промежуточный .js).
  if (!syntaxOkText(finalRenderer, rendererDir)) {
    err('ОШИБКА СИНТАКСИСА в renderer — файлы не изменены.');
    return 1;
  }
  ok('синтаксис renderer: OK');

  if (mRes.applied > 0) {
    if (!syntaxOkText(mRes.out, mainDir)) {
      err('ОШИБКА СИНТАКСИСА в main — файлы не изменены.');
      return 1;
    }
    ok('синтаксис main: OK');
  }

  // Проверка целостности структуры renderer.
  const newLitCount = literalCount(finalRenderer);
  if (newLitCount !== origLitCount) {
    err(`НАРУШЕНА СТРУКТУРА: литералов ${origLitCount} -> ${newLitCount}`);
    dim('Это признак повреждения бандла. Файлы не изменены.');
    return 1;
  }
  ok(`структура сохранена (${origLitCount.toLocaleString('ru')} литералов)`);

  // Замена файлов: пишем рядом и переименовываем.
  const tmpR = renderer + '.rusi-new';
  const tmpM = mainFile + '.rusi-new';
  fs.writeFileSync(tmpR, finalRenderer);
  fs.renameSync(tmpR, renderer);
  if (mRes.applied > 0) {
    fs.writeFileSync(tmpM, mRes.out);
    fs.renameSync(tmpM, mainFile);
  }

  // --- Итог ---
  const finalCyr = (fs.readFileSync(renderer, 'utf8').match(/[А-Яа-яЁё]/g) || []).length;
  step('Готово');
  say(`  переведено строк:        ${(rRes.applied + mRes.applied).toLocaleString('ru')}`);
  say(`  восстановлено ключей:    ${locRes.applied.toLocaleString('ru')}`);
  say(`  кириллицы в интерфейсе:  ${finalCyr.toLocaleString('ru')}`);
  say(`  резервная копия:         ${backupDir}`);
  say('');
  say(`${C.green(C.bold('LM Studio русифицирована.'))} Запустите её заново.`);
  say(`${C.dim('Откат: node rusi-lmstudio.js --restore')}`);
  return 0;
}

process.exit(main());
